/* exported
 *   LiveTranscriptionService
 *   buildWav
 *   formatLiveTranscript
 *   formatTimestamp
 *   loadLiveTranscriptionConfig
 */
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import GObject from "gi://GObject";

import { TranscriberClient } from "./transcriber.js";

Gio._promisify(
    Gio.Subprocess.prototype,
    "communicate_utf8_async",
    "communicate_utf8_finish",
);

export const LIVE_SAMPLE_RATE = 16000;
export const LIVE_CHANNELS = 1;
export const LIVE_BYTES_PER_SECOND = LIVE_SAMPLE_RATE * LIVE_CHANNELS * 2;

export type LiveBackendKind = "local" | "remote";

export interface LiveTranscriptionConfig {
    backend: LiveBackendKind;
    intervalSeconds: number;
    model?: string;
    language?: string;
    command?: string;
    remoteUrl?: string;
    remoteToken?: string;
}

export type EnvReader = (name: string) => string | null | undefined;

function envValue(readEnv: EnvReader, name: string): string | undefined {
    const value = readEnv(name)?.trim();
    return value ? value : undefined;
}

export function loadLiveTranscriptionConfig(
    readEnv: EnvReader = (name) => GLib.getenv(name),
): LiveTranscriptionConfig | null {
    const rawBackend = envValue(readEnv, "LIVE_TRANSCRIBE")?.toLowerCase();
    if (
        !rawBackend ||
        rawBackend === "0" ||
        rawBackend === "off" ||
        rawBackend === "false"
    ) {
        return null;
    }

    let backend: LiveBackendKind;
    if (rawBackend === "local" || rawBackend === "remote") {
        backend = rawBackend;
    } else {
        log(
            `Ignoring live transcription: LIVE_TRANSCRIBE must be "local" or "remote" (got "${rawBackend}")`,
        );
        return null;
    }

    let intervalSeconds = 30;
    const rawInterval = envValue(readEnv, "LIVE_TRANSCRIBE_INTERVAL");
    if (rawInterval) {
        const parsed = Number(rawInterval);
        if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 3600) {
            intervalSeconds = parsed;
        } else {
            log(
                `Ignoring invalid LIVE_TRANSCRIBE_INTERVAL="${rawInterval}"; using 30 seconds`,
            );
        }
    }

    return {
        backend,
        intervalSeconds,
        model: envValue(readEnv, "LIVE_TRANSCRIBE_MODEL"),
        language: envValue(readEnv, "LIVE_TRANSCRIBE_LANGUAGE"),
        command: envValue(readEnv, "LIVE_TRANSCRIBE_COMMAND"),
        remoteUrl: envValue(readEnv, "TRANSCRIBER_URL"),
        remoteToken: envValue(readEnv, "TRANSCRIBER_TOKEN"),
    };
}

export function formatTimestamp(seconds: number): string {
    const total = Math.max(0, Math.floor(seconds));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    return `${hours.toString().padStart(2, "0")}:${minutes
        .toString()
        .padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
}

export function formatLiveTranscript(
    startSeconds: number,
    endSeconds: number,
    text: string,
): string {
    const body = text.trim() || "(no speech detected)";
    return `[live ${formatTimestamp(startSeconds)} - ${formatTimestamp(
        endSeconds,
    )}]\n${body}\n`;
}

export function buildWav(
    pcm: Uint8Array,
    sampleRate = LIVE_SAMPLE_RATE,
    channels = LIVE_CHANNELS,
): Uint8Array {
    const bitsPerSample = 16;
    const blockAlign = (channels * bitsPerSample) / 8;
    const byteRate = sampleRate * blockAlign;
    const dataLength = pcm.length;
    const wav = new Uint8Array(44 + dataLength);
    const view = new DataView(wav.buffer);

    const writeAscii = (offset: number, text: string): void => {
        for (let i = 0; i < text.length; i++) {
            wav[offset + i] = text.charCodeAt(i);
        }
    };

    writeAscii(0, "RIFF");
    view.setUint32(4, 36 + dataLength, true);
    writeAscii(8, "WAVE");
    writeAscii(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, channels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, byteRate, true);
    view.setUint16(32, blockAlign, true);
    view.setUint16(34, bitsPerSample, true);
    writeAscii(36, "data");
    view.setUint32(40, dataLength, true);
    wav.set(pcm, 44);
    return wav;
}

interface LiveChunk {
    wav: Uint8Array;
    startSeconds: number;
    endSeconds: number;
    final: boolean;
    session: number;
}

interface LiveBackend {
    transcribe(data: Uint8Array, cancellable: Gio.Cancellable): Promise<string>;
    validate(): string | null;
    cancel(): void;
}

function executablePath(program: string): string | null {
    if (program.includes("/")) {
        return GLib.file_test(program, GLib.FileTest.IS_EXECUTABLE)
            ? program
            : null;
    }
    return GLib.find_program_in_path(program);
}

function removeTempFile(dir: string, file: string): void {
    try {
        Gio.File.new_for_path(file).delete(null);
    } catch {
        // The temporary file may already be gone.
    }
    try {
        Gio.File.new_for_path(dir).delete(null);
    } catch {
        // The temporary directory may already be gone.
    }
}

function writeTempChunk(data: Uint8Array): { dir: string; path: string } {
    const dir = GLib.dir_make_tmp("vocalis-live-XXXXXX");
    if (!dir) throw new Error("could not create a temporary directory");
    const path = GLib.build_filenamev([dir, "chunk.wav"]);
    if (!GLib.file_set_contents(path, data)) {
        removeTempFile(dir, path);
        throw new Error("could not write the audio chunk to a temporary file");
    }
    return { dir, path };
}

class LocalLiveBackend implements LiveBackend {
    private readonly config: LiveTranscriptionConfig;
    private subprocess?: Gio.Subprocess;

    constructor(config: LiveTranscriptionConfig) {
        this.config = config;
    }

    public validate(): string | null {
        try {
            this.argv("/tmp/chunk.wav");
        } catch (error) {
            return errorMessage(error);
        }
        return null;
    }

    public cancel(): void {
        this.subprocess?.force_exit();
    }

    public async transcribe(
        data: Uint8Array,
        cancellable: Gio.Cancellable,
    ): Promise<string> {
        const { dir, path } = writeTempChunk(data);
        try {
            const argv = this.argv(path);
            const subprocess = Gio.Subprocess.new(
                argv,
                Gio.SubprocessFlags.STDOUT_PIPE |
                    Gio.SubprocessFlags.STDERR_PIPE,
            );
            this.subprocess = subprocess;
            try {
                const [stdout, stderr] =
                    await subprocess.communicate_utf8_async(null, cancellable);
                if (
                    !subprocess.get_if_exited() ||
                    subprocess.get_exit_status() !== 0
                ) {
                    const detail = stderr.trim();
                    const status = subprocess.get_if_exited()
                        ? `exit status ${subprocess.get_exit_status()}`
                        : "terminated by signal";
                    throw new Error(
                        detail
                            ? `local transcription failed (${status}): ${detail}`
                            : `local transcription failed (${status})`,
                    );
                }
                return stdout;
            } finally {
                if (this.subprocess === subprocess) {
                    this.subprocess = undefined;
                }
            }
        } finally {
            removeTempFile(dir, path);
        }
    }

    private argv(audioPath: string): string[] {
        const model = this.config.model;
        if (this.config.command) {
            const [ok, tokens] = GLib.shell_parse_argv(this.config.command);
            if (!ok || !tokens || tokens.length === 0) {
                throw new Error(
                    `invalid LIVE_TRANSCRIBE_COMMAND: "${this.config.command}"`,
                );
            }
            if (this.config.command.includes("{model}") && !model) {
                throw new Error(
                    "LIVE_TRANSCRIBE_COMMAND uses {model} but LIVE_TRANSCRIBE_MODEL is not set",
                );
            }
            const argv = tokens.map((token) =>
                token
                    .replace(/\{audio\}/g, audioPath)
                    .replace(/\{model\}/g, model ?? ""),
            );
            if (!this.config.command.includes("{audio}")) argv.push(audioPath);
            if (!executablePath(argv[0])) {
                throw new Error(`local transcription command not found: ${argv[0]}`);
            }
            return argv;
        }

        const executable = executablePath("whisper-cli");
        if (!executable) {
            throw new Error(
                'local transcription command "whisper-cli" not found; install whisper.cpp or set LIVE_TRANSCRIBE_COMMAND',
            );
        }
        const argv = [executable, "-nt", "-f", audioPath];
        if (model) argv.push("-m", model);
        if (this.config.language) argv.push("-l", this.config.language);
        return argv;
    }
}

class RemoteLiveBackend implements LiveBackend {
    private readonly config: LiveTranscriptionConfig;
    private readonly client?: TranscriberClient;
    private currentJobId?: string;

    constructor(config: LiveTranscriptionConfig) {
        this.config = config;
        if (config.remoteUrl) {
            this.client = new TranscriberClient(
                config.remoteUrl,
                config.remoteToken,
            );
        }
    }

    public validate(): string | null {
        if (!this.config.remoteUrl || !this.client) {
            return "remote live transcription requires TRANSCRIBER_URL";
        }
        return null;
    }

    public cancel(): void {
        if (this.currentJobId && this.client) {
            const jobId = this.currentJobId;
            this.currentJobId = undefined;
            void this.client.cancel(jobId).catch((error: unknown) => {
                log(`Could not cancel live transcription job: ${errorMessage(error)}`);
            });
        }
    }

    public async transcribe(
        data: Uint8Array,
        cancellable: Gio.Cancellable,
    ): Promise<string> {
        if (!this.client) {
            throw new Error("remote live transcription requires TRANSCRIBER_URL");
        }
        const { dir, path } = writeTempChunk(data);
        try {
            const job = await this.client.submit(
                Gio.File.new_for_path(path),
                {
                    mode: "transcribe",
                    formats: ["txt"],
                    model: this.config.model,
                    language: this.config.language,
                },
                cancellable,
            );
            this.currentJobId = job.id;
            if (cancellable.is_cancelled()) {
                this.cancel();
                throw new Error("live transcription cancelled");
            }
            for (;;) {
                const view = await this.client.get(job.id, cancellable);
                if (view.status === "completed") {
                    const bytes = await this.client.result(
                        job.id,
                        "txt",
                        cancellable,
                    );
                    const raw = bytes.get_data();
                    return raw ? new TextDecoder().decode(raw) : "";
                }
                if (view.status === "failed" || view.status === "cancelled") {
                    throw new Error(
                        view.error ?? `transcription ${view.status}`,
                    );
                }
                await this.wait(500, cancellable);
            }
        } finally {
            if (this.currentJobId) this.currentJobId = undefined;
            removeTempFile(dir, path);
        }
    }

    private wait(milliseconds: number, cancellable: Gio.Cancellable): Promise<void> {
        return new Promise((resolve, reject) => {
            const started = GLib.get_monotonic_time();
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, 100, () => {
                if (cancellable.is_cancelled()) {
                    reject(new Error("live transcription cancelled"));
                    return GLib.SOURCE_REMOVE;
                }
                if (GLib.get_monotonic_time() - started >= milliseconds * 1000) {
                    resolve();
                    return GLib.SOURCE_REMOVE;
                }
                return GLib.SOURCE_CONTINUE;
            });
        });
    }
}

function createBackend(config: LiveTranscriptionConfig): LiveBackend {
    if (config.backend === "remote") return new RemoteLiveBackend(config);
    return new LocalLiveBackend(config);
}

function errorMessage(error: unknown): string {
    if (error instanceof Error) return error.message;
    if (error instanceof GLib.Error) return error.message;
    return String(error);
}

export class LiveTranscriptionService extends GObject.Object {
    private readonly config: LiveTranscriptionConfig;
    private readonly backend: LiveBackend;
    private queue: LiveChunk[] = [];
    private processing = false;
    private generation = 0;
    private sessionId = 0;
    private sessionEnded = false;
    private currentCancellable?: Gio.Cancellable;

    static {
        GObject.registerClass(
            {
                Signals: {
                    transcript: {
                        param_types: [
                            GObject.TYPE_STRING,
                            GObject.TYPE_DOUBLE,
                            GObject.TYPE_DOUBLE,
                            GObject.TYPE_BOOLEAN,
                            GObject.TYPE_INT,
                        ],
                    },
                    status: {
                        param_types: [
                            GObject.TYPE_STRING,
                            GObject.TYPE_BOOLEAN,
                            GObject.TYPE_INT,
                        ],
                    },
                    finished: {
                        param_types: [GObject.TYPE_INT],
                    },
                },
            },
            this,
        );
    }

    constructor(config: LiveTranscriptionConfig) {
        super();
        this.config = config;
        this.backend = createBackend(config);
    }

    public get session(): number {
        return this.sessionId;
    }

    public beginSession(): void {
        this.sessionId++;
        this.sessionEnded = false;
        const warning = this.backend.validate();
        if (warning) this.reportStatus(warning, true);
        else this.reportStatus(this.readyStatus(), false);
    }

    public endSession(): void {
        this.sessionEnded = true;
        this.maybeFinish();
    }

    public cancel(): void {
        this.generation++;
        this.queue = [];
        this.sessionEnded = false;
        this.currentCancellable?.cancel();
        this.currentCancellable = undefined;
        this.backend.cancel();
    }

    public enqueueChunk(
        path: string,
        startSeconds: number,
        endSeconds: number,
        final: boolean,
    ): void {
        let contents: Uint8Array | null = null;
        try {
            const [ok, data] = GLib.file_get_contents(path);
            if (ok && data && data.length > 0) contents = Uint8Array.from(data);
        } catch (error) {
            this.reportStatus(
                `could not read live audio chunk: ${errorMessage(error)}`,
                true,
            );
            return;
        }
        if (!contents) {
            this.reportStatus("live audio chunk was empty", true);
            return;
        }
        this.sessionEnded = false;
        this.queue.push({
            wav: contents,
            startSeconds,
            endSeconds,
            final,
            session: this.sessionId,
        });
        void this.processQueue();
    }

    private async processQueue(): Promise<void> {
        if (this.processing) return;
        this.processing = true;
        const generation = this.generation;
        try {
            while (
                generation === this.generation &&
                this.queue.length > 0
            ) {
                const chunk = this.queue.shift();
                if (!chunk) break;
                this.reportStatus(
                    `Transcribing ${formatTimestamp(
                        chunk.startSeconds,
                    )} - ${formatTimestamp(chunk.endSeconds)}…`,
                    false,
                    chunk.session,
                );
                const cancellable = new Gio.Cancellable();
                this.currentCancellable = cancellable;
                try {
                    const text = await this.backend.transcribe(
                        chunk.wav,
                        cancellable,
                    );
                    if (
                        generation !== this.generation ||
                        cancellable.is_cancelled()
                    ) {
                        break;
                    }
                    print(
                        formatLiveTranscript(
                            chunk.startSeconds,
                            chunk.endSeconds,
                            text,
                        ),
                    );
                    this.emit(
                        "transcript",
                        text,
                        chunk.startSeconds,
                        chunk.endSeconds,
                        chunk.final,
                        chunk.session,
                    );
                    this.reportStatus(
                        this.readyStatus(),
                        false,
                        chunk.session,
                    );
                } catch (error) {
                    if (
                        generation !== this.generation ||
                        cancellable.is_cancelled()
                    ) {
                        break;
                    }
                    const message = `live transcription error: ${errorMessage(
                        error,
                    )}`;
                    this.reportStatus(message, true, chunk.session);
                } finally {
                    if (this.currentCancellable === cancellable) {
                        this.currentCancellable = undefined;
                    }
                }
            }
        } finally {
            this.processing = false;
            if (this.queue.length > 0) {
                void this.processQueue();
            } else {
                this.maybeFinish();
            }
        }
    }

    private maybeFinish(): void {
        if (this.sessionEnded && !this.processing && this.queue.length === 0) {
            this.sessionEnded = false;
            this.emit("finished", this.sessionId);
        }
    }

    private readyStatus(): string {
        return `Live transcription ready (${this.config.backend}, ${
            this.config.intervalSeconds
        }s chunks)`;
    }

    private reportStatus(
        message: string,
        isError: boolean,
        session = this.sessionId,
    ): void {
        if (isError) printerr(`[live] ${message}`);
        this.emit("status", message, isError, session);
    }
}
