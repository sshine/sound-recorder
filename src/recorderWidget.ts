/* exported RecorderState RecorderWidget */
import Adw from "gi://Adw";
import Gio from "gi://Gio";
import GObject from "gi://GObject";
import Gtk from "gi://Gtk?version=4.0";

import { formatTime } from "./utils.js";
import { WaveForm, WaveType } from "./waveform.js";
import { Recorder } from "./recorder.js";
import {
    formatTimestamp,
    type LiveTranscriptionService,
} from "./liveTranscription.js";

enum RecorderState {
    Recording,
    Paused,
    Stopped,
}

export class RecorderWidget extends Gtk.Box {
    private _recorderBox!: Gtk.Box;
    private _playbackStack!: Gtk.Stack;
    private _recorderTimeBin!: Adw.Bin;
    private _recorderTime!: Gtk.Label;
    private _pauseBtn!: Gtk.Button;
    private _resumeBtn!: Gtk.Button;
    private _liveRevealer!: Gtk.Revealer;
    private _liveStatus!: Gtk.Label;
    private _liveTranscript!: Gtk.TextView;

    private recorder: Recorder;
    private waveform: WaveForm;
    private liveTranscription?: LiveTranscriptionService;
    private liveStatusMessage = "";
    private liveStatusIsError = false;
    private _recorderState: RecorderState = RecorderState.Stopped;
    public actionsGroup: Gio.SimpleActionGroup;

    static {
        GObject.registerClass(
            {
                Template: "resource:///app/drey/Vocalis/ui/recorder.ui",
                InternalChildren: [
                    "recorderBox",
                    "playbackStack",
                    "recorderTimeBin",
                    "recorderTime",
                    "pauseBtn",
                    "resumeBtn",
                    "liveRevealer",
                    "liveStatus",
                    "liveTranscript",
                ],
                Signals: {
                    canceled: {},
                    paused: {},
                    resumed: {},
                    started: {},
                    stopped: { param_types: [GObject.TYPE_OBJECT] },
                },
            },
            this,
        );
    }

    constructor(
        recorder: Recorder,
        liveTranscription?: LiveTranscriptionService,
    ) {
        super();
        this.recorder = recorder;
        this.liveTranscription = liveTranscription;

        this._liveTranscript.wrap_mode = Gtk.WrapMode.WORD_CHAR;
        if (this.liveTranscription) {
            this._liveRevealer.reveal_child = true;
            const service = this.liveTranscription;
            service.connect(
                "transcript",
                (
                    _service: LiveTranscriptionService,
                    text: string,
                    startSeconds: number,
                    endSeconds: number,
                    final: boolean,
                    session: number,
                ) => {
                    if (session !== service.session) return;
                    this.appendLiveTranscript(
                        text,
                        startSeconds,
                        endSeconds,
                        final,
                    );
                },
            );
            service.connect(
                "status",
                (
                    _service: LiveTranscriptionService,
                    message: string,
                    isError: boolean,
                    session: number,
                ) => {
                    if (session !== service.session) return;
                    this.setLiveStatus(message, isError);
                },
            );
            service.connect(
                "finished",
                (_service: LiveTranscriptionService, session: number) => {
                    if (session !== service.session) return;
                    this.setLiveStatus(_("Live transcription finished"), false);
                },
            );
        } else {
            this._liveRevealer.reveal_child = false;
        }
        this.renderLiveStatus();

        this.waveform = new WaveForm(
            {
                vexpand: true,
                valign: Gtk.Align.FILL,
            },
            WaveType.Recorder,
        );
        this._recorderBox.prepend(this.waveform);

        this.recorder.bind_property(
            "current-peak",
            this.waveform,
            "peak",
            GObject.BindingFlags.SYNC_CREATE | GObject.BindingFlags.DEFAULT,
        );
        this.recorder.connect("notify::duration", (_recorder: Recorder) => {
            this._recorderTime.set_markup(formatTime(_recorder.duration));
        });

        const actions = [
            { name: "start", callback: this.onStart.bind(this), enabled: true },
            {
                name: "pause",
                callback: this.onPause.bind(this),
                enabled: false,
            },
            { name: "stop", callback: this.onStop.bind(this), enabled: false },
            {
                name: "resume",
                callback: this.onResume.bind(this),
                enabled: false,
            },
            {
                name: "cancel",
                callback: this.onCancel.bind(this),
                enabled: false,
            },
        ];

        this.actionsGroup = new Gio.SimpleActionGroup();

        for (const { name, callback, enabled } of actions) {
            const action = new Gio.SimpleAction({ name, enabled });
            action.connect("activate", callback);
            this.actionsGroup.add_action(action);
        }

        const cancelAction = this.actionsGroup.lookup("cancel");
        const startAction = this.actionsGroup.lookup("start");
        startAction.bind_property(
            "enabled",
            cancelAction,
            "enabled",
            GObject.BindingFlags.INVERT_BOOLEAN,
        );
    }

    private onPause(): void {
        this._playbackStack.visible_child_name = "recorder-start";
        this.state = RecorderState.Paused;

        this.recorder.pause();
        this.emit("paused");
    }

    private onResume(): void {
        this._playbackStack.visible_child_name = "recorder-pause";
        this.state = RecorderState.Recording;

        this.recorder.resume();
        this.emit("resumed");
    }

    private onStart(): void {
        this.resetLiveTranscript();
        this._playbackStack.visible_child_name = "recorder-pause";
        this.state = RecorderState.Recording;

        this.recorder.start();
        this.liveTranscription?.beginSession();
        this.emit("started");
    }

    private onCancel(): void {
        this.onPause();
        const dialog = new Adw.AlertDialog({
            heading: _("Delete Recording?"),
            body: _("This recording will not be saved."),
        });

        dialog.add_response("close", _("_Resume"));
        dialog.add_response("delete", _("_Delete"));

        dialog.set_response_appearance(
            "delete",
            Adw.ResponseAppearance.DESTRUCTIVE,
        );
        dialog.set_default_response("close");

        dialog.connect("response::delete", () => {
            const recording = this.recorder.stop(false);
            this.state = RecorderState.Stopped;
            this.liveTranscription?.cancel();
            this.resetLiveTranscript();
            if (recording) {
                void recording.delete();
            }
            this.waveform.destroy();
            this.emit("canceled");
        });

        dialog.connect("response::close", this.onResume.bind(this));

        dialog.present(this.root as Gtk.Window);
    }

    private onStop(): void {
        this.state = RecorderState.Stopped;
        const recording = this.recorder.stop();
        this.waveform.destroy();
        this.liveTranscription?.endSession();
        this.emit("stopped", recording);
    }

    private appendLiveTranscript(
        text: string,
        startSeconds: number,
        endSeconds: number,
        final: boolean,
    ): void {
        const buffer = this._liveTranscript.buffer;
        const prefix = buffer.get_char_count() > 0 ? "\n\n" : "";
        const header = `[${formatTimestamp(
            startSeconds,
        )} - ${formatTimestamp(endSeconds)}]${final ? ` ${_("(final)")}` : ""}`;
        const body = text.trim() || _("(no speech detected)");
        buffer.insert(
            buffer.get_end_iter(),
            `${prefix}${header}\n${body}`,
            -1,
        );
        this._liveTranscript.scroll_to_iter(
            buffer.get_end_iter(),
            0.0,
            false,
            0.0,
            0.0,
        );
    }

    private resetLiveTranscript(): void {
        this._liveTranscript.buffer.set_text("", -1);
        this.liveStatusMessage = "";
        this.liveStatusIsError = false;
        this.renderLiveStatus();
    }

    private setLiveStatus(message: string, isError: boolean): void {
        this.liveStatusMessage = message;
        this.liveStatusIsError = isError;
        this.renderLiveStatus();
    }

    private renderLiveStatus(): void {
        if (!this._liveStatus) return;
        let message = this.liveStatusMessage || _("Live transcription");
        if (this._recorderState === RecorderState.Paused) {
            message = `${message} — ${_("paused")}`;
        }
        this._liveStatus.label = message;
        if (this.liveStatusIsError) {
            this._liveStatus.add_css_class("error");
        } else {
            this._liveStatus.remove_css_class("error");
        }
    }

    public set state(recorderState: RecorderState) {
        this._recorderState = recorderState;
        const pauseAction = this.actionsGroup.lookup(
            "pause",
        ) as Gio.SimpleAction;
        const resumeAction = this.actionsGroup.lookup(
            "resume",
        ) as Gio.SimpleAction;
        const startAction = this.actionsGroup.lookup(
            "start",
        ) as Gio.SimpleAction;
        const stopAction = this.actionsGroup.lookup("stop") as Gio.SimpleAction;

        switch (recorderState) {
            case RecorderState.Paused:
                pauseAction.enabled = false;
                resumeAction.enabled = true;
                this._resumeBtn.grab_focus();
                this._recorderTimeBin.add_css_class("paused");
                break;
            case RecorderState.Recording:
                startAction.enabled = false;
                stopAction.enabled = true;
                resumeAction.enabled = false;
                pauseAction.enabled = true;
                this._pauseBtn.grab_focus();
                this._recorderTimeBin.remove_css_class("paused");
                break;
            case RecorderState.Stopped:
                startAction.enabled = true;
                stopAction.enabled = false;
                pauseAction.enabled = false;
                resumeAction.enabled = false;
                break;
        }
        this.renderLiveStatus();
    }
}
