import { ArrowRight, Play } from "lucide-react";
import { useRef, useState } from "react";

const demo = `${import.meta.env.BASE_URL}demo/capture`;

export function Landing() {
  const player = useRef<HTMLVideoElement>(null);
  const [started, setStarted] = useState(false);

  return (
    <main id="main-content" className="landing page-width" tabIndex={-1}>
      <header className="landing-intro">
        <h1>An inbox for<br /><em>failed MCP calls.</em></h1>
        <div className="landing-intro-copy">
          <p>Connect Codex, Claude Code, Cursor or another MCP client. When a monitored tool call fails, Toolstorm records the tool name, error category and code in your inbox.</p>
          <a className="button button--primary" href="#inbox">Connect an agent <ArrowRight aria-hidden="true" /></a>
        </div>
      </header>

      <figure className="capture-film">
        <figcaption><h2 id="film-title">Watch a rate limit arrive in Toolstorm</h2><span>Screen recording</span></figcaption>
        <div className="capture-player">
          <video ref={player} aria-labelledby="film-title" controls={started} playsInline preload="none"
            poster={`${demo}.webp`} width="1280" height="720" onPlay={() => setStarted(true)}>
            <source src={`${demo}.mp4`} type="video/mp4" />
            <track kind="captions" src={`${demo}.vtt`} srcLang="en" label="English" default />
            <a href={`${demo}.mp4`}>Download the walkthrough</a>
          </video>
          {!started && <button className="capture-play" type="button" aria-label="Play the failure capture walkthrough"
            onClick={() => { setStarted(true); void player.current?.play().catch(() => setStarted(false)); }}>
            <span><Play aria-hidden="true" fill="currentColor" />Play walkthrough</span>
          </button>}
        </div>
        <details className="film-transcript">
          <summary>Read the video transcript</summary>
          <p>The inbox starts empty. Under Connect an agent, the Other option shows how to pair a local MCP server with the recorder. A client calls <code>search_documents</code>, and the server returns <code>429 Too Many Requests</code>. The recorder sends the failure to Toolstorm. The inbox displays the tool name, rate limit, code and time received. The search query and response body stay on the client.</p>
        </details>
      </figure>
    </main>
  );
}
