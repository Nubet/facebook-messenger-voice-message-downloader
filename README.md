<img src="./src/images/banner.png" alt="Facebook Messenger Voice Message Downloader banner" width="100%" />

# Facebook Messenger Voice Message Downloader

Browser extension for downloading voice messages from Facebook and Messenger and transcribing them locally, directly from the conversation page

The extension detects supported voice-message players and adds a `Download` button next to them. It supports both regular network audio URLs and audio stored in page-owned `Blob` objects

## Features

- Works on `facebook.com` and `messenger.com`
- Adds a download action next to detected voice-message players
- Supports Facebook and Messenger player layouts through separate DOM adapters
- Handles network audio and page-owned Blob audio
- Transcribes voice messages on your device without saving an audio file
- Downloads language models only after approval and reuses them locally
- Supports automatic language detection and manual language selection
- Manages downloaded languages on a dedicated extension page
- Keeps audio matching scoped to the current tab, frame, and page document
- Uses the browser's native download manager for network audio
- Lets the popup enable or disable processing
## Supported Browsers

The project is configured to build for

- Google Chrome
- Mozilla Firefox

## Local Transcription

Click `Transcribe` next to a voice message. The first use asks to download the required model. With `Auto-detect`, language detection is downloaded first; the detected language pack is a separate, explicit download. You can also choose the audio language manually. The interface stays in English.

Recognition runs in a packaged TinyASR WebAssembly worker. Audio is decoded to mono 16 kHz PCM in memory; no audio file download or upload is needed. Models are pinned to an upstream revision, checked against their exact byte size and Git blob digest, and stored in the extension's IndexedDB. Once installed, models can transcribe already available audio without a network connection.

The popup provides the default audio language and `Manage languages`, which opens an independent extension page even when Messenger is not open. Search for a language to download only its missing files, see occupied storage, or remove a downloaded language group. Languages sharing one package reuse the same files. Shared speech-detection files cannot be removed while downloaded languages depend on them. Downloads show combined progress across all required files. Keep the page that started a download open until it finishes; interrupted downloads can be retried.

One transcription runs per Messenger tab. Starting another replaces the previous operation. `Exit`, Escape and clicking the backdrop dismiss the dialog without cancelling its work. Cancellation is a separate action. Completed messages show `View transcript`; reopening the result does not run recognition again. Changing language requires `Transcribe again`, and the previous text remains available during the new attempt. Uncertain language detection asks for a manual choice. Audio is held temporarily in memory and expires after ten minutes of inactivity. Results are not persisted: a tab-memory cache keeps the 20 most recently accessed audio sources, using exact source URLs rather than message duration to avoid returning another message's text after Messenger replaces its player. Reloading or leaving the page clears the cache. Voice messages are limited to ten minutes and 64 MiB of encoded audio to bound local resource use.

Chrome and Firefox share the same application logic, IndexedDB repository, worker and interface through Extension.js. Browser-specific manifest fields configure Chrome MV3 and Firefox MV2 CSP and resource declarations. No Chrome-only offscreen API is required.

## How It Works

The extension has five runtime parts

- Popup: stores preferences and opens language management
- Content script: finds voice-message players and injects Download and Transcribe actions
- Main-world interceptor: observes audio Blobs created by page code
- Background: observes network audio, correlates players with audio candidates, validates URLs, and starts downloads
- Local transcription host: owns model storage and runs packaged WebAssembly in a worker, independently of popup lifetime

The content script does not download arbitrary URLs. A download is allowed only after an audio candidate has been matched to the selected player and passed the download URL policy

## Permissions

The manifest uses the following permissions

- `storage`: stores the enabled or disabled preference and short-lived correlation state
- `activeTab`: supports browser-tab context for the current page
- `webRequest`: observes eligible audio responses from supported media hosts
- `downloads`: starts downloads through the browser download manager; transcription does not use this API
- `https://raw.githubusercontent.com/*`: downloads the explicitly selected, versioned TinyASR model data. Executable JavaScript and WASM are bundled with the extension

Host access is limited to the media hosts used by Facebook, Messenger, related CDN responses, and the model download host

## Privacy

Audio and transcripts are processed locally and are not uploaded. The extension has no analytics, tracking service, transcription API or user account system. Installing a model makes a standard HTTPS request to GitHub's raw file host, which can observe normal request metadata such as your IP address. Audio may still need to be fetched from Facebook's media servers before it is processed.

Models are stored in the browser profile and can be removed through `Manage languages`. Audio and transcripts are never written to extension storage or diagnostic logs.


## Validation

### Development diagnostics

`npm run build:diagnostics:chrome` and `npm run build:diagnostics:firefox` build an unpacked troubleshooting version in the usual `dist/chrome` or `dist/firefox` directory. Load/reload it, then reload the conversation **before** reproducing the problem. The popup shows **Development diagnostics**, with **Export diagnostic logs** and **Clear logs**. Clear first, reproduce Download and Transcribe on one message, then export the JSON file. No developer console is required.

Diagnostics use OpenTelemetry spans with local export only. They record context startup, capture acknowledgements, Blob MIME types and metadata, media response filtering, player duration/context, matching and rejection reasons, expiry, source resolution, audio preparation, runtime state and worker outcomes. Trace/span IDs link an operation across extension contexts; source fingerprints link observations without retaining signed media URLs. The chronological JSON includes timestamps, durations, sequence numbers and a count of discarded events. It is a custom diagnostic report, not an OTLP payload.

The recorder retains at most 1,500 events and approximately 2 MB in local extension storage, including across background-worker restarts. Clear removes them. No collector, network exporter, audio, transcript, cookies or media URL tokens are configured. Export creates a local JSON file only. The first 300 main-world interceptor observations per page are retained to bound page traffic; reload to start a new capture session.

Ordinary `build:*` commands compile diagnostics off; saved settings cannot enable them. `extension dev` enables them automatically. The build flag is `FVM_DIAGNOSTICS=1`, handled by the build scripts. A diagnostic build should be used for local troubleshooting and should not be published as the release package.

Run `npm test` and `npx tsc --noEmit`, followed by `npm run build:chrome` and `npm run build:firefox`. Load the corresponding `dist` directory as an unpacked/temporary extension. After updating the extension, reload the conversation tab.

Check first-use consent, a second message with installed models, manual language selection, uncertain detection, cancellation/retry, popup close/reopen, model removal, multiple tabs and an already loaded message with networking disabled. Both URL-backed and page-owned Blob audio should work. If the source cannot be reliably matched, the panel asks you to play the message briefly and retry rather than selecting another similar recording.

## License

MIT for the extension code. TinyASR and its model files are Apache-2.0; Silero VAD is MIT. Packaged third-party notices and licenses are in `public/vendor/tinyasr/`.
