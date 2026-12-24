package de.wellenklang.app;

import androidx.annotation.OptIn;
import androidx.media3.common.C;
import androidx.media3.common.audio.AudioProcessor;
import androidx.media3.common.audio.BaseAudioProcessor;
import androidx.media3.common.util.UnstableApi;

import java.nio.ByteBuffer;
import java.util.Arrays;

/**
 * Eigene Effektkette direkt im Audio-Pfad von ExoPlayer:
 * Unterwasser (resonanter Tiefpass), Radio (Bandpass + Sättigung),
 * Echo (Delay mit Rückkopplung) und Halle (kleiner Freeverb).
 * Außerdem werden hier Pegel für den Visualizer gemessen (Bass/Mitten/Höhen).
 */
@OptIn(markerClass = UnstableApi.class)
public class FxProcessor extends BaseAudioProcessor {

    // Zielwerte 0..1 (0 = aus), werden vom Plugin gesetzt
    public static volatile float targetUnderwater = 0f;
    public static volatile float targetEcho = 0f;
    public static volatile float targetRadio = 0f;
    public static volatile float targetHall = 0f;

    // Messwerte für den Visualizer
    public static volatile float levelBass = 0f;
    public static volatile float levelMid = 0f;
    public static volatile float levelTreble = 0f;
    public static volatile float levelEnergy = 0f;

    private float underwater, echo, radio, hall;
    private int sampleRate = 44100;
    private int channels = 2;

    private Biquad[] lowpass, radioHp, radioBp, echoTone;
    private float[][] delay;
    private int delayIndex;
    private int delayLen;
    private Reverb[] reverb;

    // Analyse
    private float anaLp, anaPrev;
    private double sumBass, sumAll, sumHigh;
    private int anaCount;

    @Override
    protected AudioFormat onConfigure(AudioFormat inputAudioFormat) throws UnhandledAudioFormatException {
        if (inputAudioFormat.encoding != C.ENCODING_PCM_16BIT) {
            throw new UnhandledAudioFormatException(inputAudioFormat);
        }
        return inputAudioFormat;
    }

    /** Puffer erst beim Flush anlegen: bis dahin läuft noch Ton im alten Format durch. */
    private void allocate() {
        sampleRate = inputAudioFormat.sampleRate;
        channels = Math.max(1, inputAudioFormat.channelCount);
        lowpass = new Biquad[channels];
        radioHp = new Biquad[channels];
        radioBp = new Biquad[channels];
        echoTone = new Biquad[channels];
        reverb = new Reverb[channels];
        for (int c = 0; c < channels; c++) {
            lowpass[c] = new Biquad();
            radioHp[c] = new Biquad();
            radioBp[c] = new Biquad();
            echoTone[c] = new Biquad();
            radioHp[c].highpass(450, 0.707f, sampleRate);
            radioBp[c].bandpass(1700, 0.9f, sampleRate);
            echoTone[c].lowpass(3500, 0.707f, sampleRate);
            reverb[c] = new Reverb(sampleRate, c * 23);
        }
        delayLen = (int) (sampleRate * 0.36f);
        delay = new float[channels][delayLen];
        delayIndex = 0;
    }

    @Override
    public void queueInput(ByteBuffer input) {
        int remaining = input.remaining();
        if (remaining == 0) return;
        ByteBuffer out = replaceOutputBuffer(remaining);
        int frames = remaining / (2 * channels);

        // Parameter sanft nachführen (pro Block)
        underwater += (targetUnderwater - underwater) * 0.15f;
        echo += (targetEcho - echo) * 0.15f;
        radio += (targetRadio - radio) * 0.15f;
        hall += (targetHall - hall) * 0.15f;
        boolean useLp = underwater > 0.002f;
        if (useLp) {
            float f = (float) (20000.0 * Math.pow(380.0 / 20000.0, underwater));
            float q = 0.7f + underwater * 7f;
            for (Biquad b : lowpass) b.lowpass(f, q, sampleRate);
        }
        boolean useRadio = radio > 0.002f;
        boolean useEcho = echo > 0.002f;
        boolean useHall = hall > 0.002f;
        boolean anyFx = useLp || useRadio || useEcho || useHall;
        float echoSend = echo * 0.75f;
        float hallSend = hall * 0.9f * 0.12f;
        float drive = (float) Math.tanh(4.0);

        for (int i = 0; i < frames; i++) {
            float mono = 0f;
            for (int c = 0; c < channels; c++) {
                float x = input.getShort() / 32768f;
                if (useLp) x = lowpass[c].process(x);
                if (useRadio) {
                    float w = radioBp[c].process(radioHp[c].process(x));
                    w = (float) Math.tanh(w * 4f) / drive;
                    x = x * (1f - radio) + w * radio * 1.6f;
                }
                float y = x;
                if (useEcho || delay[c][delayIndex] != 0f) {
                    float d = echoTone[c].process(delay[c][delayIndex]);
                    delay[c][delayIndex] = x * echoSend + d * 0.42f;
                    y += d;
                }
                if (useHall || reverb[c].active()) {
                    y += reverb[c].process(x * hallSend);
                }
                // weiches, stufenloses Begrenzen – nur wenn ein Effekt den Pegel verändert
                float mag = Math.abs(y);
                if (anyFx && mag > 0.8f) y = Math.signum(y) * (0.8f + 0.2f * (float) Math.tanh((mag - 0.8f) / 0.2f));
                out.putShort((short) Math.max(-32768, Math.min(32767, Math.round(y * 32767f))));
                mono += y;
            }
            delayIndex++;
            if (delayIndex >= delayLen) delayIndex = 0;
            mono /= channels;
            analyse(mono);
        }
        input.position(input.limit());
        out.flip();
    }

    private void analyse(float x) {
        float a = 0.021f; // ~150 Hz bei 44.1 kHz
        anaLp += (x - anaLp) * a;
        float hp = x - anaPrev;
        anaPrev = x;
        sumBass += anaLp * anaLp;
        sumAll += x * x;
        sumHigh += hp * hp;
        if (++anaCount >= 1024) {
            float bass = (float) Math.sqrt(sumBass / anaCount);
            float all = (float) Math.sqrt(sumAll / anaCount);
            float high = (float) Math.sqrt(sumHigh / anaCount);
            levelBass = Math.min(1f, bass * 3.2f);
            levelMid = Math.min(1f, all * 2.6f);
            levelTreble = Math.min(1f, high * 7f);
            levelEnergy = Math.min(1f, all * 2.8f);
            sumBass = sumAll = sumHigh = 0;
            anaCount = 0;
        }
    }

    @Override
    protected void onFlush() {
        if (inputAudioFormat.sampleRate <= 0 || inputAudioFormat.channelCount <= 0) return;
        if (delay == null || inputAudioFormat.sampleRate != sampleRate || inputAudioFormat.channelCount != channels) {
            allocate();
            return;
        }
        for (float[] d : delay) Arrays.fill(d, 0f);
        for (Reverb r : reverb) r.clear();
    }

    @Override
    protected void onReset() {
        delay = null;
        reverb = null;
    }

    // ------------------------------------------------------------------ Biquad (RBJ)
    static final class Biquad {
        float b0 = 1, b1, b2, a1, a2, z1, z2;

        float process(float x) {
            float y = b0 * x + z1;
            z1 = b1 * x - a1 * y + z2;
            z2 = b2 * x - a2 * y;
            return y;
        }

        void lowpass(float f, float q, int sr) {
            double w = 2 * Math.PI * Math.min(f, sr * 0.45) / sr;
            double al = Math.sin(w) / (2 * q), cs = Math.cos(w), a0 = 1 + al;
            b0 = (float) ((1 - cs) / 2 / a0);
            b1 = (float) ((1 - cs) / a0);
            b2 = b0;
            a1 = (float) (-2 * cs / a0);
            a2 = (float) ((1 - al) / a0);
        }

        void highpass(float f, float q, int sr) {
            double w = 2 * Math.PI * f / sr;
            double al = Math.sin(w) / (2 * q), cs = Math.cos(w), a0 = 1 + al;
            b0 = (float) ((1 + cs) / 2 / a0);
            b1 = (float) (-(1 + cs) / a0);
            b2 = b0;
            a1 = (float) (-2 * cs / a0);
            a2 = (float) ((1 - al) / a0);
        }

        void bandpass(float f, float q, int sr) {
            double w = 2 * Math.PI * f / sr;
            double al = Math.sin(w) / (2 * q), cs = Math.cos(w), a0 = 1 + al;
            b0 = (float) (al / a0);
            b1 = 0;
            b2 = (float) (-al / a0);
            a1 = (float) (-2 * cs / a0);
            a2 = (float) ((1 - al) / a0);
        }
    }

    // ------------------------------------------------------------------ kleiner Freeverb
    static final class Reverb {
        final float[][] combs;
        final int[] combIdx;
        final float[] combStore;
        final float[][] allpass;
        final int[] apIdx;
        float energy;

        Reverb(int sr, int spread) {
            int[] combLens = {1116, 1188, 1277, 1356, 1422, 1491};
            int[] apLens = {556, 441, 341};
            float scale = sr / 44100f;
            combs = new float[combLens.length][];
            for (int i = 0; i < combLens.length; i++) combs[i] = new float[(int) ((combLens[i] + spread) * scale)];
            combIdx = new int[combLens.length];
            combStore = new float[combLens.length];
            allpass = new float[apLens.length][];
            for (int i = 0; i < apLens.length; i++) allpass[i] = new float[(int) ((apLens[i] + spread) * scale)];
            apIdx = new int[apLens.length];
        }

        boolean active() {
            return energy > 1e-6f;
        }

        float process(float in) {
            float out = 0f;
            for (int i = 0; i < combs.length; i++) {
                float[] buf = combs[i];
                float y = buf[combIdx[i]];
                combStore[i] = y * 0.75f + combStore[i] * 0.25f; // Dämpfung
                buf[combIdx[i]] = in + combStore[i] * 0.86f;
                if (++combIdx[i] >= buf.length) combIdx[i] = 0;
                out += y;
            }
            for (int i = 0; i < allpass.length; i++) {
                float[] buf = allpass[i];
                float b = buf[apIdx[i]];
                buf[apIdx[i]] = out + b * 0.5f;
                out = b - out;
                if (++apIdx[i] >= buf.length) apIdx[i] = 0;
            }
            energy = energy * 0.9995f + Math.abs(out) * 0.0005f + Math.abs(in);
            return out;
        }

        void clear() {
            for (float[] c : combs) Arrays.fill(c, 0f);
            for (float[] a : allpass) Arrays.fill(a, 0f);
            Arrays.fill(combStore, 0f);
            energy = 0f;
        }
    }
}
