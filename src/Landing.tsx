import { ArrowRight, Pause, Volume2 } from "lucide-react";
import { useRef, useState } from "react";
import { chapters, durationLabel, transcript } from "./lib/walkthrough";

function demoFile(extension: "mp4" | "vtt" | "webp") {
  return `${import.meta.env.BASE_URL}demo/capture.${extension}?v=guided`;
}

function timestamp(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
}

export function Landing() {
  const player = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [chapter, setChapter] = useState(0);
  const [playbackError, setPlaybackError] = useState(false);
  const [buffering, setBuffering] = useState(false);

  function playbackFailed() {
    setPlaybackError(true);
    setBuffering(false);
    setPlaying(false);
  }

  function play(start?: number) {
    const video = player.current;
    if (!video) return;
    setPlaybackError(false);
    if (start !== undefined) video.currentTime = start;
    else {
      video.muted = false;
      if (video.volume === 0) video.volume = 1;
    }
    void video.play().catch((error: DOMException) => {
      if (error.name !== "AbortError") playbackFailed();
    });
  }

  return (
    <main id="main-content" className="landing page-width" tabIndex={-1}>
      <header className="landing-intro">
        <div>
          <h1>MCP <em>failure inbox</em></h1>
          <p>Capture failed tool calls from Codex, Claude Code or Cursor and inspect their error codes in one place.</p>
        </div>
        <a className="button button--quiet" href="#inbox">Connect an agent <ArrowRight aria-hidden="true" /></a>
      </header>

      <section className="walkthrough" aria-labelledby="film-title">
        <div className="walkthrough-layout">
          <header className="walkthrough-heading">
            <div><h2 id="film-title">Setup walkthrough</h2>{durationLabel && <span>{durationLabel}</span>}</div>
            <button className="button button--primary walkthrough-play" onClick={() => playing ? player.current?.pause() : play()}>
              {playing ? <Pause aria-hidden="true" /> : <Volume2 aria-hidden="true" />}
              {playing ? "Pause walkthrough" : "Play with sound"}
            </button>
          </header>
          <div className="walkthrough-screen">
            <div className="film-frame">
              <video ref={player} aria-label="Narrated video showing how to connect an agent and capture an MCP failure"
                controls playsInline preload="metadata" width="1280" height="720" poster={demoFile("webp")}
                onPlay={() => { setPlaying(true); setBuffering(true); setPlaybackError(false); }}
                onPlaying={() => setBuffering(false)}
                onWaiting={(event) => { if (!event.currentTarget.paused) setBuffering(true); }}
                onPause={() => { setPlaying(false); setBuffering(false); }}
                onEnded={() => { setPlaying(false); setBuffering(false); }}
                onError={playbackFailed}
                onTimeUpdate={(event) => {
                  const current = event.currentTarget.currentTime;
                  const next = chapters.findIndex((item) => item.start > current);
                  setChapter(next < 0 ? chapters.length - 1 : Math.max(0, next - 1));
                }}>
                <source src={demoFile("mp4")} type="video/mp4" onError={playbackFailed} />
                <track kind="captions" src={demoFile("vtt")} srcLang="en" label="English" default />
                <a href={demoFile("mp4")}>Open the walkthrough video</a>
              </video>
              <div className="film-status" role="status">{buffering && !playbackError && <span><i className="button-spinner" aria-hidden="true" />Loading video…</span>}</div>
            </div>
            {playbackError && <p role="status" className="walkthrough-error">Playback couldn’t start. <a href={demoFile("mp4")}>Open the video directly</a> or read the transcript below.</p>}
          </div>
          <nav className="film-chapters" aria-label="Video chapters">
            <h3>Chapters</h3>
            <ol>
              {chapters.map(({title, start}, i) => (
                <li key={start}><button type="button" aria-current={chapter === i ? "step" : undefined}
                  aria-label={`Play ${title} at ${timestamp(start)}`} onClick={() => play(start)}>
                  <span className="chapter-time">{timestamp(start)}</span><span>{title}</span>
                </button></li>
              ))}
            </ol>
          </nav>
        </div>
        <details className="film-transcript">
          <summary>Read the transcript</summary>
          {transcript.map((paragraph, i) => <p key={i}>{paragraph}</p>)}
        </details>
      </section>
    </main>
  );
}
