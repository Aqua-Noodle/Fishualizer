package de.wellenklang.app;

import android.Manifest;
import android.content.ComponentName;
import android.content.ContentUris;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.util.Base64;

import androidx.annotation.OptIn;
import androidx.core.content.ContextCompat;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.PlaybackParameters;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.session.MediaController;
import androidx.media3.session.SessionToken;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.common.util.concurrent.ListenableFuture;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * Brücke zwischen Web-Oberfläche und nativer Wiedergabe:
 * Musikbibliothek (MediaStore, ohne Kopien), Warteschlange, Tempo/Tonhöhe,
 * Effekte, Pegel für den Visualizer und Bild-im-Bild.
 */
@OptIn(markerClass = UnstableApi.class)
@CapacitorPlugin(
        name = "FishPlayer",
        permissions = {
                @Permission(alias = "audio", strings = {Manifest.permission.READ_MEDIA_AUDIO}),
                @Permission(alias = "storage", strings = {Manifest.permission.READ_EXTERNAL_STORAGE})
        }
)
public class FishPlayerPlugin extends Plugin {

    private static FishPlayerPlugin instance;
    private static boolean pipEnabled = true;

    private final Handler main = new Handler(Looper.getMainLooper());
    private ListenableFuture<MediaController> future;
    private MediaController controller;
    private final List<Runnable> pending = new ArrayList<>();
    private boolean ticking = false;
    private int tick = 0;
    private boolean visible = true;

    @Override
    public void load() {
        instance = this;
        connect();
    }

    private void connect() {
        SessionToken token = new SessionToken(getContext(), new ComponentName(getContext(), PlaybackService.class));
        future = new MediaController.Builder(getContext(), token).buildAsync();
        future.addListener(() -> {
            try {
                controller = future.get();
                controller.addListener(new Player.Listener() {
                    @Override
                    public void onEvents(Player player, Player.Events events) {
                        emitState();
                        ensureTicker();
                    }
                });
                for (Runnable r : pending) r.run();
                pending.clear();
                emitState();
            } catch (Exception e) {
                controller = null;
            }
        }, ContextCompat.getMainExecutor(getContext()));
    }

    /** Führt r auf dem Main-Thread aus, sobald der Controller verbunden ist. */
    private void withController(Runnable r) {
        main.post(() -> {
            if (controller != null) r.run();
            else pending.add(r);
        });
    }

    // ------------------------------------------------------------------ Status & Pegel
    private JSObject state() {
        JSObject o = new JSObject();
        if (controller == null) {
            o.put("ready", false);
            return o;
        }
        o.put("ready", true);
        o.put("playing", controller.isPlaying());
        o.put("playWhenReady", controller.getPlayWhenReady());
        o.put("index", controller.getCurrentMediaItemIndex());
        MediaItem item = controller.getCurrentMediaItem();
        o.put("id", item != null ? item.mediaId : null);
        o.put("position", controller.getCurrentPosition());
        long d = controller.getDuration();
        o.put("duration", d == C.TIME_UNSET ? -1 : d);
        o.put("speed", controller.getPlaybackParameters().speed);
        o.put("state", controller.getPlaybackState());
        o.put("count", controller.getMediaItemCount());
        o.put("stamp", System.currentTimeMillis());
        return o;
    }

    private void emitState() {
        notifyListeners("state", state());
    }

    private void ensureTicker() {
        if (ticking || !visible || controller == null || !controller.isPlaying()) return;
        ticking = true;
        main.postDelayed(this::doTick, 33);
    }

    private void doTick() {
        // Bildschirm aus / App im Hintergrund: keine Pegel senden (spart Akku)
        if (!visible || controller == null || !controller.isPlaying()) {
            ticking = false;
            emitState();
            return;
        }
        JSObject lv = new JSObject();
        lv.put("bass", FxProcessor.levelBass);
        lv.put("mid", FxProcessor.levelMid);
        lv.put("treble", FxProcessor.levelTreble);
        lv.put("energy", FxProcessor.levelEnergy);
        notifyListeners("levels", lv);
        if (++tick % 15 == 0) emitState();
        main.postDelayed(this::doTick, 33);
    }

    // ------------------------------------------------------------------ Bibliothek
    private String permAlias() {
        return Build.VERSION.SDK_INT >= 33 ? "audio" : "storage";
    }

    @PluginMethod
    public void checkLibraryPermission(PluginCall call) {
        JSObject o = new JSObject();
        o.put("granted", getPermissionState(permAlias()) == PermissionState.GRANTED);
        call.resolve(o);
    }

    @PluginMethod
    public void scanLibrary(PluginCall call) {
        if (getPermissionState(permAlias()) != PermissionState.GRANTED) {
            requestPermissionForAlias(permAlias(), call, "permCallback");
            return;
        }
        doScan(call);
    }

    @PermissionCallback
    private void permCallback(PluginCall call) {
        if (getPermissionState(permAlias()) == PermissionState.GRANTED) doScan(call);
        else call.reject("Kein Zugriff auf Musik erlaubt", "denied");
    }

    private void doScan(PluginCall call) {
        new Thread(() -> {
            JSArray songs = new JSArray();
            Uri base = MediaStore.Audio.Media.EXTERNAL_CONTENT_URI;
            boolean hasRel = Build.VERSION.SDK_INT >= 29;
            List<String> proj = new ArrayList<>();
            proj.add(MediaStore.Audio.Media._ID);
            proj.add(MediaStore.Audio.Media.TITLE);
            proj.add(MediaStore.Audio.Media.ARTIST);
            proj.add(MediaStore.Audio.Media.ALBUM);
            proj.add(MediaStore.Audio.Media.DURATION);
            proj.add(MediaStore.Audio.Media.SIZE);
            proj.add(MediaStore.Audio.Media.DISPLAY_NAME);
            proj.add(MediaStore.Audio.Media.DATE_MODIFIED);
            proj.add(hasRel ? MediaStore.Audio.Media.RELATIVE_PATH : MediaStore.Audio.Media.DATA);
            try (Cursor c = getContext().getContentResolver().query(base, proj.toArray(new String[0]),
                    MediaStore.Audio.Media.DURATION + " >= ?", new String[]{"15000"},
                    MediaStore.Audio.Media.TITLE + " COLLATE NOCASE ASC")) {
                if (c != null) {
                    while (c.moveToNext()) {
                        long id = c.getLong(0);
                        JSObject s = new JSObject();
                        s.put("id", "ms:" + id);
                        s.put("uri", ContentUris.withAppendedId(base, id).toString());
                        s.put("title", c.getString(1));
                        String artist = c.getString(2);
                        s.put("artist", artist == null || artist.equals("<unknown>") ? "" : artist);
                        s.put("album", c.getString(3));
                        s.put("duration", c.getLong(4));
                        s.put("size", c.getLong(5));
                        s.put("fileName", c.getString(6));
                        s.put("modified", c.getLong(7));
                        String path = c.getString(8);
                        if (!hasRel && path != null) {
                            // /storage/emulated/0/Music/Album/x.mp3 -> Music/Album/
                            int root = path.indexOf("/0/");
                            String rel = root >= 0 ? path.substring(root + 3) : path;
                            int slash = rel.lastIndexOf('/');
                            path = slash >= 0 ? rel.substring(0, slash + 1) : "";
                        }
                        s.put("folder", path == null ? "" : path);
                        songs.put(s);
                    }
                }
            } catch (Exception e) {
                call.reject("Musik konnte nicht gelesen werden: " + e.getMessage());
                return;
            }
            JSObject res = new JSObject();
            res.put("songs", songs);
            call.resolve(res);
        }).start();
    }

    // ------------------------------------------------------------------ Wiedergabe
    @PluginMethod
    public void setQueue(PluginCall call) {
        JSArray items = call.getArray("items");
        int index = call.getInt("index", 0);
        long start = call.getData().optLong("position", 0L);
        boolean play = call.getBoolean("play", true);
        List<MediaItem> list = parseItems(items);
        if (list == null || list.isEmpty()) {
            call.reject("Ungültige Warteschlange");
            return;
        }
        withController(() -> {
            controller.setMediaItems(list, Math.max(0, Math.min(index, list.size() - 1)), start);
            controller.prepare();
            controller.setPlayWhenReady(play);
            call.resolve();
        });
    }

    private List<MediaItem> parseItems(JSArray items) {
        if (items == null) return null;
        List<MediaItem> list = new ArrayList<>();
        try {
            for (int i = 0; i < items.length(); i++) {
                JSONObject o = items.getJSONObject(i);
                list.add(new MediaItem.Builder()
                        .setMediaId(o.getString("id"))
                        .setUri(Uri.parse(o.getString("uri")))
                        .setMediaMetadata(new MediaMetadata.Builder()
                                .setTitle(o.optString("title", ""))
                                .setArtist(o.optString("artist", ""))
                                .setAlbumTitle(o.optString("album", ""))
                                .build())
                        .build());
            }
        } catch (Exception e) {
            return null;
        }
        return list;
    }

    /** Reihenfolge um den laufenden Song herum austauschen, ohne die Wiedergabe zu unterbrechen. */
    @PluginMethod
    public void updateQueue(PluginCall call) {
        List<MediaItem> list = parseItems(call.getArray("items"));
        int index = call.getInt("index", 0);
        if (list == null || index < 0 || index >= list.size()) {
            call.reject("Ungültige Warteschlange");
            return;
        }
        withController(() -> {
            MediaItem cur = controller.getCurrentMediaItem();
            if (cur == null || !cur.mediaId.equals(list.get(index).mediaId)) {
                call.reject("Song hat gewechselt");
                return;
            }
            int at = controller.getCurrentMediaItemIndex();
            int count = controller.getMediaItemCount();
            if (at + 1 < count) controller.removeMediaItems(at + 1, count);
            if (at > 0) controller.removeMediaItems(0, at);
            if (index + 1 < list.size()) controller.addMediaItems(new ArrayList<>(list.subList(index + 1, list.size())));
            if (index > 0) controller.addMediaItems(0, new ArrayList<>(list.subList(0, index)));
            call.resolve();
        });
    }

    @PluginMethod
    public void play(PluginCall call) {
        withController(() -> {
            if (controller.getPlaybackState() == Player.STATE_ENDED) controller.seekTo(0, 0);
            if (controller.getPlaybackState() == Player.STATE_IDLE) controller.prepare();
            controller.play();
            call.resolve();
        });
    }

    @PluginMethod
    public void pause(PluginCall call) {
        withController(() -> {
            controller.pause();
            call.resolve();
        });
    }

    @PluginMethod
    public void seekTo(PluginCall call) {
        long ms = call.getData().optLong("position", 0L);
        withController(() -> {
            controller.seekTo(ms);
            call.resolve();
        });
    }

    @PluginMethod
    public void skipTo(PluginCall call) {
        int index = call.getInt("index", 0);
        withController(() -> {
            controller.seekTo(index, 0);
            if (controller.getPlaybackState() == Player.STATE_IDLE) controller.prepare();
            controller.play();
            call.resolve();
        });
    }

    @PluginMethod
    public void setRepeat(PluginCall call) {
        String mode = call.getString("mode", "off");
        withController(() -> {
            controller.setRepeatMode("one".equals(mode) ? Player.REPEAT_MODE_ONE
                    : "all".equals(mode) ? Player.REPEAT_MODE_ALL : Player.REPEAT_MODE_OFF);
            call.resolve();
        });
    }

    @PluginMethod
    public void setPlayback(PluginCall call) {
        float speed = call.getFloat("speed", 1f);
        float pitch = call.getFloat("pitch", 1f);
        withController(() -> {
            controller.setPlaybackParameters(new PlaybackParameters(speed, pitch));
            call.resolve();
        });
    }

    @PluginMethod
    public void setEffects(PluginCall call) {
        FxProcessor.targetUnderwater = call.getFloat("underwater", 0f);
        FxProcessor.targetEcho = call.getFloat("echo", 0f);
        FxProcessor.targetRadio = call.getFloat("radio", 0f);
        FxProcessor.targetHall = call.getFloat("hall", 0f);
        call.resolve();
    }

    @PluginMethod
    public void setArtwork(PluginCall call) {
        String b64 = call.getString("base64");
        if (b64 == null) {
            call.reject("kein Bild");
            return;
        }
        byte[] data = Base64.decode(b64, Base64.DEFAULT);
        main.post(() -> {
            PlaybackService.setArtwork(data);
            call.resolve();
        });
    }

    @PluginMethod
    public void getState(PluginCall call) {
        // auf die Verbindung warten, sonst sieht laufende Musik beim App-Start wie „nichts läuft“ aus
        withController(() -> call.resolve(state()));
    }

    // ------------------------------------------------------------------ Bild-im-Bild
    @PluginMethod
    public void setPip(PluginCall call) {
        pipEnabled = call.getBoolean("enabled", true);
        call.resolve();
    }

    @PluginMethod
    public void enterPip(PluginCall call) {
        main.post(() -> {
            if (getActivity() instanceof MainActivity) ((MainActivity) getActivity()).enterPip();
            call.resolve();
        });
    }

    static boolean shouldEnterPip() {
        return pipEnabled && instance != null && instance.controller != null && instance.controller.isPlaying();
    }

    static void notifyPip(boolean active) {
        if (instance == null) return;
        JSObject o = new JSObject();
        o.put("active", active);
        instance.notifyListeners("pip", o);
    }

    static void notifyError(String title) {
        if (instance == null) return;
        JSObject o = new JSObject();
        o.put("title", title);
        instance.notifyListeners("playerror", o);
    }

    @Override
    protected void handleOnStart() {
        visible = true;
        main.post(() -> {
            if (controller == null) return;
            emitState();
            ensureTicker();
        });
    }

    @Override
    protected void handleOnStop() {
        visible = false;
    }

    @Override
    protected void handleOnDestroy() {
        if (future != null) MediaController.releaseFuture(future);
        controller = null;
        instance = null;
    }
}
