/* exported Row */
import Gdk from "gi://Gdk?version=4.0";
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import GObject from "gi://GObject";
import Gtk from "gi://Gtk?version=4.0";

import { PendingTranscriptions } from "./pendingTranscriptions.js";
import { Recording } from "./recording.js";
import {
    TranscriberClient,
    type JobView,
    type TranscribeMode,
} from "./transcriber.js";
import { displayDateTime, formatTime } from "./utils.js";
import { WaveForm, WaveType } from "./waveform.js";

export enum RowState {
    Playing,
    Paused,
}

export class Row extends Gtk.ListBoxRow {
    private _playbackStack!: Gtk.Stack;
    private _mainStack!: Gtk.Stack;
    private _waveformStack!: Gtk.Stack;
    private _rightStack!: Gtk.Stack;
    private _name!: Gtk.Label;
    private _entry!: Gtk.Entry;
    private _date!: Gtk.Label;
    private _duration!: Gtk.Label;
    private _revealer!: Gtk.Revealer;
    private _playbackControls!: Gtk.Box;
    private _playBtn!: Gtk.Button;
    private _pauseBtn!: Gtk.Button;
    private _transcribeBtn!: Gtk.Button;
    private _transcribeStack!: Gtk.Stack;
    private _transcribeSpinner!: Gtk.Spinner;

    public recording: Recording;
    private _expanded: boolean;
    private _editMode: boolean;
    private _state: RowState;

    public waveform: WaveForm;
    private actionGroup: Gio.SimpleActionGroup;
    private exportDialog?: Gtk.FileChooserNative | null;

    private saveRenameAction: Gio.SimpleAction;
    private renameAction: Gio.SimpleAction;
    private pauseAction: Gio.SimpleAction;
    private playAction: Gio.SimpleAction;
    private transcribeAction: Gio.SimpleAction;
    private keyController: Gtk.EventControllerKey;

    private transcriber?: TranscriberClient;
    private transcribeJobId?: string;
    private transcribeMode: TranscribeMode = "transcribe";
    private transcribeTimeout?: number;
    private transcribePolling = false;

    static {
        GObject.registerClass(
            {
                Template: "resource:///app/drey/Vocalis/ui/row.ui",
                InternalChildren: [
                    "playbackStack",
                    "mainStack",
                    "waveformStack",
                    "rightStack",
                    "name",
                    "entry",
                    "date",
                    "duration",
                    "revealer",
                    "playbackControls",
                    "saveBtn",
                    "playBtn",
                    "pauseBtn",
                    "transcribeBtn",
                    "transcribeStack",
                    "transcribeSpinner",
                ],
                Signals: {
                    play: { param_types: [GObject.TYPE_STRING] },
                    pause: {},
                    "seek-backward": {},
                    "seek-forward": {},
                    deleted: {},
                    transcribed: { param_types: [GObject.TYPE_STRING] },
                },
                Properties: {
                    expanded: GObject.ParamSpec.boolean(
                        "expanded",
                        "Row active status",
                        "Row active status",
                        GObject.ParamFlags.READWRITE |
                            GObject.ParamFlags.CONSTRUCT,
                        false,
                    ),
                },
            },
            this,
        );
    }

    constructor(recording: Recording) {
        super();

        this.recording = recording;
        this._expanded = false;
        this._editMode = false;
        this._state = RowState.Paused;

        const transcriberUrl = GLib.getenv("TRANSCRIBER_URL");
        if (transcriberUrl) {
            this.transcriber = new TranscriberClient(
                transcriberUrl,
                GLib.getenv("TRANSCRIBER_TOKEN"),
            );
            this._transcribeBtn.visible = true;
        } else {
            this._transcribeBtn.visible = false;
        }

        this.waveform = new WaveForm(
            {
                margin_top: 18,
                height_request: 60,
            },
            WaveType.Player,
        );
        this._waveformStack.add_named(this.waveform, "wave");

        if (this.recording.peaks.length > 0) {
            this.waveform.peaks = this.recording.peaks;
            this._waveformStack.visible_child_name = "wave";
        } else {
            void this.recording.loadPeaks();
        }

        if (recording.timeModified)
            this._date.label = displayDateTime(recording.timeModified);
        else this._date.label = displayDateTime(recording.timeCreated);

        recording.bind_property(
            "name",
            this._name,
            "label",
            GObject.BindingFlags.SYNC_CREATE | GObject.BindingFlags.DEFAULT,
        );
        recording.bind_property(
            "name",
            this._entry,
            "text",
            GObject.BindingFlags.SYNC_CREATE | GObject.BindingFlags.DEFAULT,
        );
        this.bind_property(
            "expanded",
            this._revealer,
            "reveal_child",
            GObject.BindingFlags.SYNC_CREATE | GObject.BindingFlags.DEFAULT,
        );

        this.actionGroup = new Gio.SimpleActionGroup();

        const exportAction = new Gio.SimpleAction({ name: "export" });
        exportAction.connect("activate", () => {
            const window = this.root as Gtk.Window;
            this.exportDialog = Gtk.FileChooserNative.new(
                _("Export Recording"),
                window,
                Gtk.FileChooserAction.SAVE,
                _("_Export"),
                _("_Cancel"),
            );
            this.exportDialog.set_current_name(
                `${this.recording.name}.${this.recording.extension}`,
            );
            this.exportDialog.connect(
                "response",
                (_dialog: Gtk.FileChooserNative, response: number) => {
                    // eslint-disable-next-line @typescript-eslint/no-unsafe-enum-comparison
                    if (response === Gtk.ResponseType.ACCEPT) {
                        const dest = this.exportDialog?.get_file();
                        if (dest) this.recording.save(dest);
                    }
                    this.exportDialog?.destroy();
                    this.exportDialog = null;
                },
            );
            this.exportDialog.show();
        });
        this.actionGroup.add_action(exportAction);

        this.saveRenameAction = new Gio.SimpleAction({
            name: "save",
            enabled: false,
        });
        this.saveRenameAction.connect(
            "activate",
            this.onRenameRecording.bind(this),
        );
        this.actionGroup.add_action(this.saveRenameAction);

        this.renameAction = new Gio.SimpleAction({
            name: "rename",
            enabled: true,
        });
        this.renameAction.connect("activate", (action: Gio.SimpleAction) => {
            this.editMode = true;
            action.enabled = false;
        });
        this.renameAction.bind_property(
            "enabled",
            this.saveRenameAction,
            "enabled",
            GObject.BindingFlags.INVERT_BOOLEAN,
        );
        this.actionGroup.add_action(this.renameAction);

        this.pauseAction = new Gio.SimpleAction({
            name: "pause",
            enabled: false,
        });
        this.pauseAction.connect("activate", () => {
            this.emit("pause");
            this.state = RowState.Paused;
        });
        this.actionGroup.add_action(this.pauseAction);

        this.playAction = new Gio.SimpleAction({ name: "play", enabled: true });
        this.playAction.connect("activate", () => {
            this.emit("play", this.recording.uri);
            this.state = RowState.Playing;
        });
        this.actionGroup.add_action(this.playAction);

        const deleteAction = new Gio.SimpleAction({ name: "delete" });
        deleteAction.connect("activate", () => {
            this.cancelTranscription();
            this.emit("deleted");
        });
        this.actionGroup.add_action(deleteAction);

        this.transcribeAction = new Gio.SimpleAction({
            name: "transcribe",
            enabled: this.transcriber !== undefined,
        });
        this.transcribeAction.connect("activate", () => {
            void this.transcribe();
        });
        this.actionGroup.add_action(this.transcribeAction);

        const seekBackAction = new Gio.SimpleAction({ name: "seek-backward" });
        seekBackAction.connect("activate", () => {
            RowState;
        });
        this.actionGroup.add_action(seekBackAction);

        const seekForwardAction = new Gio.SimpleAction({
            name: "seek-forward",
        });
        seekForwardAction.connect("activate", () => {
            this.emit("seek-forward");
        });
        this.actionGroup.add_action(seekForwardAction);

        this.insert_action_group("recording", this.actionGroup);

        const pending = PendingTranscriptions.getDefault().find(
            this.recording.uri,
        );
        if (pending && this.transcriber) {
            this.transcribeMode = pending.mode;
            this.transcribeJobId = pending.jobId;
            this.beginPolling();
        }

        this.waveform.connect("gesture-pressed", () => {
            this.pauseAction.activate(null);
        });

        this.keyController = Gtk.EventControllerKey.new();
        this.keyController.connect(
            "key-pressed",
            (_controller: Gtk.EventControllerKey, key: number) => {
                this._entry.remove_css_class("error");

                if (key === Gdk.KEY_Escape) this.editMode = false;
            },
        );
        this._entry.add_controller(this.keyController);

        this._entry.connect("activate", () => {
            this.saveRenameAction.activate(null);
        });

        this.recording.connect("peaks-updated", (_recording: Recording) => {
            this._waveformStack.visible_child_name = "wave";
            this.waveform.peaks = _recording.peaks;
        });

        this.recording.connect("peaks-loading", () => {
            this._waveformStack.visible_child_name = "loading";
        });

        // Force LTR, we don't want forward/play/backward
        this._playbackControls.set_direction(Gtk.TextDirection.LTR);

        // Force LTR, we don't want reverse hh:mm::ss
        this._duration.set_direction(Gtk.TextDirection.LTR);
        this._duration.set_markup(formatTime(recording.duration));
        recording.connect("notify::duration", () => {
            this._duration.label = formatTime(recording.duration);
        });
    }

    private onRenameRecording(): void {
        try {
            if (this._name.label !== this._entry.text)
                this.recording.name = this._entry.text;

            this.editMode = false;
            this.renameAction.enabled = true;
            this._entry.remove_css_class("error");
        } catch (e) {
            this._entry.add_css_class("error");
        }
    }

    public stopTranscriptionPolling(): void {
        if (this.transcribeTimeout) {
            GLib.source_remove(this.transcribeTimeout);
            this.transcribeTimeout = undefined;
        }
    }

    public cancelTranscription(): void {
        this.stopTranscriptionPolling();
        if (this.transcribeJobId && this.transcriber) {
            void this.transcriber
                .cancel(this.transcribeJobId)
                .catch((error: unknown) => {
                    log(`Could not cancel transcription: ${error}`);
                });
        }
        this.transcribeJobId = undefined;
        PendingTranscriptions.getDefault().remove(this.recording.uri);
        this.setTranscribing(false);
    }

    private async transcribe(): Promise<void> {
        if (!this.transcriber || this.transcribeJobId) return;
        this.transcribeMode =
            GLib.getenv("TRANSCRIBER_MODE") === "full" ? "full" : "transcribe";
        this.setTranscribing(true);
        try {
            const job = await this.transcriber.submit(this.recording.file, {
                mode: this.transcribeMode,
                formats: ["txt", "srt", "md"],
            });
            this.transcribeJobId = job.id;
            PendingTranscriptions.getDefault().add({
                jobId: job.id,
                recordingUri: this.recording.uri,
                inputName: this.recording.name ?? job.id,
                mode: this.transcribeMode,
                submittedAt: new Date().toISOString(),
            });
            this.beginPolling();
        } catch (error) {
            this.setTranscribing(false);
            this.emit(
                "transcribed",
                _("Transcription failed: %s").format(errorMessage(error)),
            );
        }
    }

    private beginPolling(): void {
        if (!this.transcriber) return;
        this.setTranscribing(true);
        if (this.transcribeTimeout) return;
        this.transcribeTimeout = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT,
            1,
            () => {
                void this.pollTranscription();
                return GLib.SOURCE_CONTINUE;
            },
        );
        void this.pollTranscription();
    }

    private async pollTranscription(): Promise<void> {
        if (
            !this.transcriber ||
            !this.transcribeJobId ||
            this.transcribePolling
        )
            return;
        const jobId = this.transcribeJobId;
        this.transcribePolling = true;
        try {
            const view = await this.transcriber.get(jobId);
            this.updateProgress(view);
            if (view.status === "completed") {
                await this.downloadResult(view);
                this.finish(
                    true,
                    _('Transcript saved next to "%s"').format(
                        this.recording.name ?? "",
                    ),
                );
            } else if (
                view.status === "failed" ||
                view.status === "cancelled"
            ) {
                this.finish(
                    false,
                    view.error ??
                        _("Transcription %s").format(view.status),
                );
            }
        } catch (error) {
            this.finish(
                false,
                _("Transcription service unreachable: %s").format(
                    errorMessage(error),
                ),
                true,
            );
        } finally {
            this.transcribePolling = false;
        }
    }

    private async downloadResult(view: JobView): Promise<void> {
        const parent = this.recording.file.get_parent();
        if (!parent) throw new Error("the recording has no parent directory");
        const stem = this.recording.stem;

        const primary: Array<[string, string]> = [
            ["txt", "txt"],
            ["srt", "srt"],
            ["md", "md"],
        ];
        for (const [artifact, extension] of primary) {
            await this.downloadArtifact(
                view.id,
                artifact,
                parent.get_child(`${stem}.${extension}`),
            );
        }

        const bundle = parent.get_child(`${stem}.transcriber`);
        try {
            bundle.make_directory_with_parents(null);
        } catch (error) {
            if (
                !(
                    error instanceof GLib.Error &&
                    error.matches(
                        Gio.IOErrorEnum,
                        Gio.IOErrorEnum.EXISTS,
                    )
                )
            ) {
                throw error;
            }
        }

        const analysis = ["transcript.json", "vad.csv"];
        if (this.transcribeMode === "full") {
            analysis.push(
                "diarization.txt",
                "overlaps.csv",
                "overlaps-annotated.csv",
                "turns.jsonl",
            );
        }
        for (const name of analysis) {
            await this.downloadArtifact(
                view.id,
                name,
                bundle.get_child(name),
            );
        }
    }

    private async downloadArtifact(
        jobId: string,
        artifact: string,
        destination: Gio.File,
    ): Promise<boolean> {
        if (!this.transcriber) return false;
        const bytes = await this.transcriber.tryResult(jobId, artifact);
        if (!bytes) return false;
        await this.writeFile(destination, bytes);
        return true;
    }

    private writeFile(file: Gio.File, bytes: GLib.Bytes): Promise<void> {
        return new Promise((resolve, reject) => {
            file.replace_contents_bytes_async(
                bytes,
                null,
                false,
                Gio.FileCreateFlags.REPLACE_DESTINATION,
                null,
                (object, result) => {
                    try {
                        object?.replace_contents_finish(result);
                        resolve();
                    } catch (error) {
                        reject(error);
                    }
                },
            );
        });
    }

    private setTranscribing(active: boolean): void {
        if (!this.transcriber) return;
        this._transcribeStack.visible_child_name = active
            ? "spinner"
            : "icon";
        this._transcribeSpinner.spinning = active;
        this._transcribeBtn.tooltip_text = active
            ? _("Transcribing…")
            : _("Transcribe");
        this.transcribeAction.enabled =
            !active && !this._editMode && this.transcriber !== undefined;
    }

    private updateProgress(view: JobView): void {
        const percent = Math.round(view.progress * 100);
        this._transcribeBtn.tooltip_text = `${_("Transcribing…")} ${percent}% (${view.stage})`;
    }

    private finish(
        success: boolean,
        message?: string,
        keepPending = false,
    ): void {
        this.stopTranscriptionPolling();
        this.transcribeJobId = undefined;
        if (!keepPending)
            PendingTranscriptions.getDefault().remove(this.recording.uri);
        this.setTranscribing(false);
        if (message) this.emit("transcribed", message);
        if (!success) log(`Transcription did not finish: ${message}`);
    }

    public set editMode(state: boolean) {
        this._mainStack.visible_child_name = state ? "edit" : "display";
        this._editMode = state;

        if (state) {
            if (!this.expanded) this.activate();
            this._entry.grab_focus();
            /* TODO: this._saveBtn.grab_default(); */
            this._rightStack.visible_child_name = "save";
        } else {
            this._rightStack.visible_child_name = "options";
            this.grab_focus();
        }

        for (const action of this.actionGroup.list_actions()) {
            if (action !== "save") {
                const someAction = this.actionGroup.lookup(
                    action,
                ) as Gio.SimpleAction;
                someAction.enabled = !state;
            }
        }

        this.transcribeAction.enabled =
            !state &&
            this.transcribeJobId === undefined &&
            this.transcriber !== undefined;
    }

    public get editMode(): boolean {
        return this._editMode;
    }

    public set expanded(state: boolean) {
        this._expanded = state;
        this.notify("expanded");
    }

    public get expanded(): boolean {
        return this._expanded;
    }

    public set state(rowState: RowState) {
        this._state = rowState;

        switch (rowState) {
            case RowState.Playing:
                this.playAction.enabled = false;
                this.pauseAction.enabled = true;
                this._playbackStack.visible_child_name = "pause";
                this._pauseBtn.grab_focus();
                break;
            case RowState.Paused:
                this.playAction.enabled = true;
                this.pauseAction.enabled = false;
                this._playbackStack.visible_child_name = "play";
                this._playBtn.grab_focus();
                break;
        }
    }

    public get state(): RowState {
        return this._state;
    }
}

function errorMessage(error: unknown): string {
    if (error instanceof Error) return error.message;
    return String(error);
}
