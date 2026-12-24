package de.wellenklang.app;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.annotation.OptIn;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.audio.AudioProcessor;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.audio.AudioSink;
import androidx.media3.exoplayer.audio.DefaultAudioSink;
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;

/**
 * Hintergrund-Wiedergabe: ExoPlayer in einem Media-Session-Dienst.
 * Dadurch läuft Musik bei gesperrtem Bildschirm weiter, und Android zeigt
 * Steuerung in Benachrichtigung, Sperrbildschirm und für Kopfhörer/Bluetooth.
 */
@OptIn(markerClass = UnstableApi.class)
public class PlaybackService extends MediaSessionService {

    @Nullable
    private MediaSession session;

    // Direkter Zugriff im selben Prozess (nur Main-Thread): Cover setzen
    @Nullable
    private static ExoPlayer player;
    @Nullable
    private static byte[] artwork;
    @Nullable
    private static String artworkId;
    private int errorsInRow = 0;

    /** Szenen-Standbild als Cover des laufenden Songs. */
    static void setArtwork(byte[] data) {
        artwork = data;
        applyArtwork();
    }

    private static void applyArtwork() {
        if (player == null || artwork == null) return;
        MediaItem current = player.getCurrentMediaItem();
        if (current == null) return;
        // altes Bild beim vorigen Song wieder entfernen, sonst sammeln sich die Bilder im Speicher
        if (artworkId != null && !artworkId.equals(current.mediaId)) {
            for (int i = 0; i < player.getMediaItemCount(); i++) {
                MediaItem it = player.getMediaItemAt(i);
                if (it.mediaId.equals(artworkId)) {
                    player.replaceMediaItem(i, withArtwork(it, null));
                    break;
                }
            }
        }
        artworkId = current.mediaId;
        player.replaceMediaItem(player.getCurrentMediaItemIndex(), withArtwork(current, artwork));
    }

    private static MediaItem withArtwork(MediaItem item, @Nullable byte[] data) {
        return item.buildUpon()
                .setMediaMetadata(item.mediaMetadata.buildUpon()
                        .setArtworkData(data, data == null ? null : MediaMetadata.PICTURE_TYPE_FRONT_COVER)
                        .build())
                .build();
    }

    @Override
    public void onCreate() {
        super.onCreate();
        DefaultRenderersFactory renderers = new DefaultRenderersFactory(this) {
            @Override
            protected AudioSink buildAudioSink(@NonNull Context context, boolean enableFloatOutput, boolean enableAudioTrackPlaybackParams) {
                return new DefaultAudioSink.Builder(context)
                        .setAudioProcessors(new AudioProcessor[]{new FxProcessor()})
                        .setEnableFloatOutput(false)
                        .build();
            }
        };
        final ExoPlayer exo = new ExoPlayer.Builder(this, renderers)
                .setAudioAttributes(new AudioAttributes.Builder()
                        .setUsage(C.USAGE_MEDIA)
                        .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
                        .build(), true)
                .setHandleAudioBecomingNoisy(true)
                .setWakeMode(C.WAKE_MODE_LOCAL)
                .build();

        player = exo;
        exo.addListener(new Player.Listener() {
            @Override
            public void onMediaItemTransition(@Nullable MediaItem item, int reason) {
                // auch bei gesperrtem Bildschirm (Oberfläche schläft) ein Cover zeigen
                if (item != null && !item.mediaId.equals(artworkId)) applyArtwork();
            }

            @Override
            public void onIsPlayingChanged(boolean isPlaying) {
                if (isPlaying) errorsInRow = 0;
            }

            @Override
            public void onPlayerError(@NonNull PlaybackException error) {
                // defekte Datei: melden und mit dem nächsten Song weitermachen
                MediaItem bad = exo.getCurrentMediaItem();
                CharSequence title = bad != null ? bad.mediaMetadata.title : null;
                FishPlayerPlugin.notifyError(title == null ? "" : title.toString());
                if (++errorsInRow <= 5 && exo.hasNextMediaItem()) {
                    exo.seekToNextMediaItem();
                    exo.prepare();
                    exo.play();
                }
            }
        });

        Intent open = getPackageManager().getLaunchIntentForPackage(getPackageName());
        PendingIntent pi = PendingIntent.getActivity(this, 0, open,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        session = new MediaSession.Builder(this, exo).setSessionActivity(pi).build();
    }

    @Nullable
    @Override
    public MediaSession onGetSession(@NonNull MediaSession.ControllerInfo controllerInfo) {
        return session;
    }

    @Override
    public void onTaskRemoved(@Nullable Intent rootIntent) {
        if (session != null) {
            Player p = session.getPlayer();
            if (!p.getPlayWhenReady() || p.getMediaItemCount() == 0) stopSelf();
        }
    }

    @Override
    public void onDestroy() {
        if (session != null) {
            session.getPlayer().release();
            session.release();
            session = null;
        }
        player = null;
        artworkId = null;
        super.onDestroy();
    }
}
