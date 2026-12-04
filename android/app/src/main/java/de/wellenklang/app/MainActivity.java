package de.wellenklang.app;

import android.app.PictureInPictureParams;
import android.content.res.Configuration;
import android.os.Bundle;
import android.util.Rational;

import androidx.activity.EdgeToEdge;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(FishPlayerPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }

    /** Beim Verlassen der App während der Wiedergabe: Mini-Fenster mit dem Visualizer. */
    @Override
    protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (FishPlayerPlugin.shouldEnterPip()) enterPip();
    }

    public void enterPip() {
        try {
            PictureInPictureParams params = new PictureInPictureParams.Builder()
                    .setAspectRatio(new Rational(5, 3))
                    .build();
            enterPictureInPictureMode(params);
        } catch (Exception ignored) {
            // Gerät unterstützt kein Bild-im-Bild
        }
    }

    @Override
    public void onPictureInPictureModeChanged(boolean isInPictureInPictureMode, Configuration newConfig) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig);
        FishPlayerPlugin.notifyPip(isInPictureInPictureMode);
    }
}
