import "./styles.css";

const app = document.querySelector("#app");

app.innerHTML = `
  <div class="page-shell">
    <header class="hero">
      <div class="hero__noise"></div>
      <nav class="topbar">
        <div class="brand">
          <span class="brand__crest">LA</span>
          <div>
            <p class="eyebrow">Luftwaffe Intelligence Network</p>
            <h1>Luftwaffe Abwehr</h1>
          </div>
        </div>
        <div class="topbar__status">
          <span class="status-dot"></span>
          Frontend staging ready for Vercel
        </div>
      </nav>

      <section class="hero__content">
        <div class="hero__copy">
          <p class="kicker">Strategic Frontend</p>
          <h2>One intelligence surface for territory, operations, patrols, and GeoFS activity.</h2>
          <p class="lede">
            This site is the new web front-end for LUFT Abwehr. It is separated from the Discord bots so your Raspberry Pi keeps running operations while Vercel handles the public-facing site.
          </p>
          <div class="hero__actions">
            <a class="button button--primary" href="#launch-plan">Deployment Plan</a>
            <a class="button button--secondary" href="#modules">Planned Modules</a>
          </div>
        </div>

        <aside class="intel-panel">
          <p class="intel-panel__label">Initial Surface</p>
          <ul class="intel-list">
            <li>Interactive territory map</li>
            <li>Campaign and base status board</li>
            <li>Sightings and callsign watchlists</li>
            <li>Personnel and patrol intelligence</li>
          </ul>
        </aside>
      </section>
    </header>

    <main class="content">
      <section class="section-grid" id="modules">
        <article class="card card--wide">
          <p class="card__eyebrow">Map Layer</p>
          <h3>Territory and campaign visualization</h3>
          <p>
            The first production module should be a live GMRP map with ownership overlays, campaign state, and base markers. This app is structured so that map pages can be added without touching the bot runtime.
          </p>
        </article>

        <article class="card">
          <p class="card__eyebrow">Intel Feed</p>
          <h3>Sightings</h3>
          <p>Expose sightings, watch tags, callsign changes, and monitored activity as filtered web views.</p>
        </article>

        <article class="card">
          <p class="card__eyebrow">Operations</p>
          <h3>Ops Board</h3>
          <p>Publish campaign state, base incidents, repairs, and readiness to a cleaner dashboard than Discord embeds.</p>
        </article>

        <article class="card">
          <p class="card__eyebrow">Personnel</p>
          <h3>Member Intel</h3>
          <p>Searchable profile pages, promotion readiness, patrol history, and training status can sit behind the same frontend.</p>
        </article>
      </section>

      <section class="launch-plan" id="launch-plan">
        <div class="launch-plan__header">
          <p class="card__eyebrow">Vercel Setup</p>
          <h3>Deploy this folder, not the bot root</h3>
        </div>
        <ol class="steps">
          <li>Push this repo to GitHub with the new <code>apps/abwehr-site</code> folder.</li>
          <li>In Vercel, import the repo and set the Root Directory to <code>apps/abwehr-site</code>.</li>
          <li>Keep the Framework Preset as <code>Vite</code> if detected automatically.</li>
          <li>Use the default build command <code>npm run build</code> and output directory <code>dist</code>.</li>
          <li>Attach your preferred domain later once the staging deployment is live.</li>
        </ol>
      </section>
    </main>
  </div>
`;
