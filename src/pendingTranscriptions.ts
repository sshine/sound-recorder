/* exported PendingTranscriptions */
import Gio from "gi://Gio";
import GLib from "gi://GLib";

import type { TranscribeMode } from "./transcriber.js";

const CacheFile = Gio.file_new_for_path(
    GLib.build_filenamev([
        GLib.get_user_cache_dir(),
        pkg.name,
        "pending-transcriptions.json",
    ]),
);

export interface PendingTranscription {
    jobId: string;
    recordingUri: string;
    inputName: string;
    mode: TranscribeMode;
    submittedAt: string;
}

interface PendingFile {
    jobs: PendingTranscription[];
}

export class PendingTranscriptions {
    private static instance?: PendingTranscriptions;
    private jobs: PendingTranscription[] = [];

    private constructor() {
        this.load();
    }

    public static getDefault(): PendingTranscriptions {
        if (!PendingTranscriptions.instance)
            PendingTranscriptions.instance = new PendingTranscriptions();
        return PendingTranscriptions.instance;
    }

    public find(recordingUri: string): PendingTranscription | undefined {
        return this.jobs.find((job) => job.recordingUri === recordingUri);
    }

    public add(job: PendingTranscription): void {
        this.jobs = this.jobs.filter(
            (candidate) => candidate.recordingUri !== job.recordingUri,
        );
        this.jobs.push(job);
        this.save();
    }

    public remove(recordingUri: string): void {
        const before = this.jobs.length;
        this.jobs = this.jobs.filter(
            (job) => job.recordingUri !== recordingUri,
        );
        if (this.jobs.length !== before) this.save();
    }

    public pruneMissing(): void {
        const before = this.jobs.length;
        this.jobs = this.jobs.filter((job) => {
            const file = Gio.File.new_for_uri(job.recordingUri);
            return file.query_exists(null);
        });
        if (this.jobs.length !== before) this.save();
    }

    private load(): void {
        try {
            const path = CacheFile.get_path();
            if (!path) return;
            const [ok, contents] = GLib.file_get_contents(path);
            if (!ok || !contents) return;
            const parsed = JSON.parse(
                new TextDecoder().decode(contents),
            ) as PendingFile;
            if (Array.isArray(parsed.jobs)) this.jobs = parsed.jobs;
        } catch {
            // A missing or malformed cache is not a reason to fail startup.
            this.jobs = [];
        }
    }

    private save(): void {
        try {
            const payload: PendingFile = { jobs: this.jobs };
            const bytes = new TextEncoder().encode(JSON.stringify(payload));
            CacheFile.replace_contents(
                bytes,
                null,
                false,
                Gio.FileCreateFlags.REPLACE_DESTINATION,
                null,
            );
        } catch (error) {
            log(`Could not save pending transcriptions: ${error}`);
        }
    }
}
