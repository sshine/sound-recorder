/* exported TranscriberClient */
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import Soup from "gi://Soup?version=3.0";

Gio._promisify(
    Soup.Session.prototype,
    "send_and_read_async",
    "send_and_read_finish",
);

export type TranscribeMode = "full" | "transcribe";

export interface JobOptions {
    mode: TranscribeMode;
    formats?: string[];
    language?: string;
    model?: string;
    num_speakers?: number;
}

export interface CreatedJob {
    id: string;
    status: string;
    queue_position: number;
    status_url: string;
    events_url: string;
    result_url: string;
}

export type JobStatus =
    | "queued"
    | "running"
    | "completed"
    | "failed"
    | "cancelled";

export interface JobView {
    id: string;
    status: JobStatus;
    stage: string;
    progress: number;
    stage_progress?: number | null;
    audio_seconds?: number | null;
    audio_total_seconds?: number | null;
    queue_position?: number | null;
    error?: string | null;
    input_name: string;
}

export class TranscriberClient {
    private readonly base: string;
    private readonly token?: string;
    private readonly session: Soup.Session;

    constructor(base: string, token?: string | null) {
        this.base = base.replace(/\/+$/, "");
        this.token = token || undefined;
        this.session = new Soup.Session();
        this.session.timeout = 600;
    }

    public async submit(
        file: Gio.File,
        options: JobOptions,
        cancellable?: Gio.Cancellable | null,
    ): Promise<CreatedJob> {
        const [bytes] = await file.load_bytes_async(cancellable ?? null);
        if (!bytes) throw new Error("could not read the recording");
        const name = file.get_basename() ?? "recording";
        const message = this.message(
            "POST",
            this.url("/v1/jobs", {
                filename: name,
                mode: options.mode,
                formats: (options.formats ?? ["txt", "srt", "md"]).join(","),
                language: options.language,
                model: options.model,
                num_speakers: options.num_speakers,
            }),
        );
        message.set_request_body_from_bytes(
            "application/octet-stream",
            bytes,
        );
        const body = await this.send(message, cancellable);
        return JSON.parse(body) as CreatedJob;
    }

    public async get(
        id: string,
        cancellable?: Gio.Cancellable | null,
    ): Promise<JobView> {
        const message = this.message("GET", this.url(`/v1/jobs/${id}`));
        const body = await this.send(message, cancellable);
        return JSON.parse(body) as JobView;
    }

    public async result(
        id: string,
        format: string,
        cancellable?: Gio.Cancellable | null,
    ): Promise<GLib.Bytes> {
        const message = this.message(
            "GET",
            this.url(`/v1/jobs/${id}/result/${format}`),
        );
        return this.sendBytes(message, cancellable);
    }

    public async tryResult(
        id: string,
        format: string,
        cancellable?: Gio.Cancellable | null,
    ): Promise<GLib.Bytes | null> {
        const message = this.message(
            "GET",
            this.url(`/v1/jobs/${id}/result/${format}`),
        );
        const bytes = await this.session.send_and_read_async(
            message,
            GLib.PRIORITY_DEFAULT,
            cancellable ?? null,
        );
        const status = message.get_status();
        if (status === 404) return null;
        if (status < 200 || status >= 300) {
            throw new Error(this.errorText(status, bytes));
        }
        return bytes;
    }

    public async cancel(id: string): Promise<void> {
        const message = this.message("DELETE", this.url(`/v1/jobs/${id}`));
        await this.session.send_and_read_async(
            message,
            GLib.PRIORITY_DEFAULT,
            null,
        );
    }

    private message(method: string, url: string): Soup.Message {
        const message = Soup.Message.new(method, url);
        if (!message) throw new Error(`invalid URL: ${url}`);
        message.request_headers.append(
            "Content-Type",
            "application/octet-stream",
        );
        message.request_headers.append("Accept", "application/json, */*");
        if (this.token) {
            message.request_headers.append(
                "Authorization",
                `Bearer ${this.token}`,
            );
        }
        return message;
    }

    private async send(
        message: Soup.Message,
        cancellable?: Gio.Cancellable | null,
    ): Promise<string> {
        const bytes = await this.sendBytes(message, cancellable);
        const data = bytes.get_data();
        return data ? new TextDecoder().decode(data) : "";
    }

    private async sendBytes(
        message: Soup.Message,
        cancellable?: Gio.Cancellable | null,
    ): Promise<GLib.Bytes> {
        const bytes = await this.session.send_and_read_async(
            message,
            GLib.PRIORITY_DEFAULT,
            cancellable ?? null,
        );
        const status = message.get_status();
        if (status < 200 || status >= 300) {
            throw new Error(this.errorText(status, bytes));
        }
        if (!bytes) throw new Error("the service returned an empty response");
        return bytes;
    }

    private errorText(status: number, bytes: GLib.Bytes | null): string {
        const data = bytes?.get_data();
        if (data) {
            try {
                const parsed = JSON.parse(
                    new TextDecoder().decode(data),
                ) as { error?: { message?: string; code?: string } };
                if (parsed.error?.message) {
                    return `HTTP ${status}: ${parsed.error.message}`;
                }
            } catch {
                // Fall through to the raw body.
            }
            return `HTTP ${status}: ${new TextDecoder().decode(data)}`;
        }
        return `HTTP ${status}`;
    }

    private url(
        path: string,
        query?: Record<string, string | number | undefined>,
    ): string {
        let url = `${this.base}${path}`;
        if (query) {
            const pairs = Object.entries(query)
                .filter(([, value]) => value !== undefined && value !== "")
                .map(
                    ([key, value]) =>
                        `${encodeURIComponent(key)}=${encodeURIComponent(
                            String(value),
                        )}`,
                );
            if (pairs.length > 0) url += `?${pairs.join("&")}`;
        }
        return url;
    }
}
