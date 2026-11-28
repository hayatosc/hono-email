<script lang="ts">
  export interface AdapterItem {
    id: string
    name: string
    subpath: string
    badge: string
    description: string
    docsHref: string
    iconSvg: string
    importLine: string
    extraImport?: string
    adapterLines: string[]
  }

  let { adapters = [] }: { adapters: AdapterItem[] } = $props()

  let selectedId = $state(adapters[0]?.id ?? 'resend')
  let copyStatus = $state<'idle' | 'copied' | 'error'>('idle')
  let copyTimer: ReturnType<typeof setTimeout> | undefined
  let tabButtons: (HTMLButtonElement | null)[] = []

  let active = $derived(adapters.find((a) => a.id === selectedId) ?? adapters[0])

  function clearCopyFeedback() {
    if (copyTimer) {
      clearTimeout(copyTimer)
      copyTimer = undefined
    }
    copyStatus = 'idle'
  }

  function selectAdapter(id: string) {
    selectedId = id
    clearCopyFeedback()
  }

  function handleTabKeydown(event: KeyboardEvent, index: number) {
    const count = adapters.length
    if (count === 0) return

    let nextIndex: number
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowRight':
        nextIndex = (index + 1) % count
        break
      case 'ArrowUp':
      case 'ArrowLeft':
        nextIndex = (index - 1 + count) % count
        break
      case 'Home':
        nextIndex = 0
        break
      case 'End':
        nextIndex = count - 1
        break
      default:
        return
    }

    event.preventDefault()
    tabButtons[nextIndex]?.focus()
  }

  function getPlainCode(item: AdapterItem): string {
    const imports = [
      `import { sendEmail } from 'hono-email'`,
      item.extraImport,
      item.importLine,
      `import { WelcomeEmail } from './welcome.email'`,
    ].filter(Boolean)

    const adapterBlock = item.adapterLines.map((l) => `  ${l}`).join('\n')

    return [
      ...imports,
      '',
      'await sendEmail({',
      adapterBlock,
      `  from: 'hello@acme.dev',`,
      `  to: ['ada@example.com'],`,
      `  subject: 'Welcome to Acme',`,
      '  jsx: <WelcomeEmail name="Ada" />,',
      '})',
    ].join('\n')
  }

  function setTimedCopyStatus(targetId: string, status: 'copied' | 'error', durationMs: number) {
    if (selectedId !== targetId) return
    if (copyTimer) clearTimeout(copyTimer)
    copyStatus = status
    copyTimer = setTimeout(() => {
      if (selectedId === targetId) {
        copyStatus = 'idle'
      }
      copyTimer = undefined
    }, durationMs)
  }

  function copyCode() {
    if (!active) return
    const targetId = active.id
    if (!navigator.clipboard?.writeText) {
      setTimedCopyStatus(targetId, 'error', 3500)
      return
    }
    navigator.clipboard
      .writeText(getPlainCode(active))
      .then(() => {
        setTimedCopyStatus(targetId, 'copied', 1600)
      })
      .catch(() => {
        setTimedCopyStatus(targetId, 'error', 3500)
      })
  }
</script>

<div class="showcase">
  <div class="selector-col">
    <div class="selector-list" role="tablist" aria-label="Email transport adapters">
      {#each adapters as item, i (item.id)}
        {@const isActive = item.id === active?.id}
        <button
          bind:this={tabButtons[i]}
          type="button"
          role="tab"
          tabindex={isActive ? 0 : -1}
          aria-selected={isActive}
          aria-controls="adapter-code-panel"
          id={`adapter-tab-${item.id}`}
          class={['adapter-btn', isActive && 'is-active']}
          onclick={() => selectAdapter(item.id)}
          onkeydown={(e) => handleTabKeydown(e, i)}
        >
          <span class="adapter-icon" aria-hidden="true">
            {@html item.iconSvg}
          </span>
          <span class="adapter-meta">
            <span class="adapter-name">{item.name}</span>
            <code class="adapter-subpath">{item.subpath}</code>
          </span>
          <span class="adapter-badge">{item.badge}</span>
        </button>
      {/each}
    </div>

    <div class="extras">
      <span class="extras-label">Also included:</span>
      <a href="/adapters/testing/">Testing adapters</a>
      <span class="sep" aria-hidden="true">/</span>
      <a href="/adapters/void/">Void</a>
      <span class="sep" aria-hidden="true">/</span>
      <a href="/api/custom-adapters/">Custom adapter API</a>
    </div>
  </div>

  {#if active}
    <div
      class="code-col"
      role="tabpanel"
      id="adapter-code-panel"
      aria-labelledby={`adapter-tab-${active.id}`}
    >
      <figure class="window">
        <div class="bar">
          <span class="dots" aria-hidden="true"><i></i><i></i><i></i></span>
          <span class="filename">send.tsx</span>
          <button
            type="button"
            class={[
              'copy-btn',
              copyStatus === 'copied' && 'is-copied',
              copyStatus === 'error' && 'is-error',
            ]}
            onclick={copyCode}
            aria-label="Copy example code"
          >
            {#if copyStatus === 'copied'}
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <path
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.6"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  d="M3 8.5l3.5 3.5L13 4.5"
                />
              </svg>
              <span>Copied</span>
            {:else if copyStatus === 'error'}
              <span>Copy failed</span>
            {:else}
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <path
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.4"
                  d="M5.5 5.5v-2A1.5 1.5 0 0 1 7 2h5.5A1.5 1.5 0 0 1 14 3.5V9a1.5 1.5 0 0 1-1.5 1.5h-2M2 7.5A1.5 1.5 0 0 1 3.5 6H9a1.5 1.5 0 0 1 1.5 1.5V13A1.5 1.5 0 0 1 9 14.5H3.5A1.5 1.5 0 0 1 2 13z"
                />
              </svg>
              <span>Copy</span>
            {/if}
          </button>
        </div>

        {#if copyStatus === 'error'}
          <p class="copy-error" role="status" aria-live="polite">
            Clipboard access was blocked. Select the code below and copy it manually.
          </p>
        {/if}

        <div class="code-body">
          <pre><code><span class="line"><span class="kw">import</span> &#123; sendEmail &#125; <span class="kw">from</span> <span class="str">'hono-email'</span></span>{#if active.extraImport}
<span class="line is-hl">{active.extraImport}</span>{/if}
<span class="line is-hl">{active.importLine}</span>
<span class="line"><span class="kw">import</span> &#123; WelcomeEmail &#125; <span class="kw">from</span> <span class="str">'./welcome.email'</span></span>
<span class="line"> </span>
<span class="line"><span class="kw">await</span> <span class="fn">sendEmail</span>(&#123;</span>{#each active.adapterLines as line}
<span class="line is-hl">  {line}</span>{/each}
<span class="line">  <span class="prop">from</span>: <span class="str">'hello@acme.dev'</span>,</span>
<span class="line">  <span class="prop">to</span>: [<span class="str">'ada@example.com'</span>],</span>
<span class="line">  <span class="prop">subject</span>: <span class="str">'Welcome to Acme'</span>,</span>
<span class="line">  <span class="prop">jsx</span>: <span class="tag">&lt;WelcomeEmail</span> <span class="prop">name</span>=<span class="str">"Ada"</span> <span class="tag">/&gt;</span>,</span>
<span class="line">&#125;)</span></code></pre>
        </div>

        <div class="window-foot">
          <p class="foot-desc">{active.description}</p>
          <a class="foot-link" href={active.docsHref}>
            <span>{active.name} docs</span>
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
              <path
                fill="none"
                stroke="currentColor"
                stroke-width="1.6"
                stroke-linecap="round"
                stroke-linejoin="round"
                d="M3 8h10M9 4l4 4-4 4"
              />
            </svg>
          </a>
        </div>
      </figure>
    </div>
  {/if}
</div>

<style>
  .showcase {
    margin-top: 2.25rem;
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr);
    gap: 1.5rem;
    align-items: start;
  }

  /* ── Selector list ──────────────────────────────────────── */
  .selector-col {
    display: flex;
    flex-direction: column;
    gap: 0.9rem;
  }
  .selector-list {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
  }
  .adapter-btn {
    display: flex;
    align-items: center;
    gap: 0.85rem;
    width: 100%;
    padding: 0.72rem 0.9rem;
    border: 1px solid var(--sl-color-hairline);
    border-radius: 0.65rem;
    background: var(--sl-color-bg);
    color: var(--sl-color-gray-2);
    text-align: left;
    cursor: pointer;
    transition:
      border-color 0.15s ease,
      background-color 0.15s ease,
      color 0.15s ease;
  }
  .adapter-btn:hover {
    border-color: var(--sl-color-gray-4);
    background: var(--sl-color-bg-inline-code);
    color: var(--sl-color-white);
  }
  .adapter-btn:focus-visible {
    outline: 2px solid var(--lp-accent);
    outline-offset: 2px;
  }
  .adapter-btn.is-active {
    border-color: color-mix(in srgb, var(--lp-accent) 55%, var(--sl-color-hairline));
    background: color-mix(in srgb, var(--lp-accent) 8%, var(--sl-color-bg-inline-code));
    color: var(--sl-color-white);
  }

  .adapter-icon {
    display: inline-grid;
    place-items: center;
    width: 2.1rem;
    height: 2.1rem;
    flex-shrink: 0;
    border-radius: 0.45rem;
    border: 1px solid var(--sl-color-hairline);
    background: var(--sl-color-bg-inline-code);
    color: var(--sl-color-gray-3);
    transition:
      border-color 0.15s ease,
      color 0.15s ease,
      background-color 0.15s ease;
  }
  .adapter-icon :global(svg) {
    width: 1.1rem;
    height: 1.1rem;
    display: block;
  }
  .adapter-icon :global(svg:not([fill])) {
    fill: currentColor;
  }
  .adapter-btn.is-active .adapter-icon {
    border-color: color-mix(in srgb, var(--lp-accent) 45%, transparent);
    background: color-mix(in srgb, var(--lp-accent) 14%, transparent);
    color: var(--lp-accent);
  }

  .adapter-meta {
    display: flex;
    flex-direction: column;
    gap: 0.1rem;
    min-width: 0;
    flex: 1;
  }
  .adapter-name {
    font-size: 0.94rem;
    font-weight: 600;
    line-height: 1.25;
    color: inherit;
  }
  .adapter-subpath {
    font-family: var(--sl-font-mono);
    font-size: 0.74rem;
    color: var(--sl-color-gray-3);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .adapter-badge {
    flex-shrink: 0;
    padding: 0.18rem 0.5rem;
    border-radius: 999px;
    border: 1px solid var(--sl-color-hairline);
    font-family: var(--sl-font-mono);
    font-size: 0.68rem;
    color: var(--sl-color-gray-3);
    background: var(--sl-color-bg);
  }
  .adapter-btn.is-active .adapter-badge {
    border-color: color-mix(in srgb, var(--lp-accent) 35%, var(--sl-color-hairline));
    color: var(--sl-color-gray-1);
  }

  .extras {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.45rem;
    padding-inline: 0.25rem;
    font-size: 0.82rem;
    color: var(--sl-color-gray-3);
  }
  .extras-label {
    color: var(--sl-color-gray-3);
  }
  .extras a {
    color: var(--sl-color-gray-2);
    text-decoration: underline;
    text-underline-offset: 3px;
    text-decoration-color: var(--sl-color-hairline);
    transition:
      color 0.15s ease,
      text-decoration-color 0.15s ease;
  }
  .extras a:hover {
    color: var(--sl-color-white);
    text-decoration-color: var(--lp-accent);
  }
  .sep {
    opacity: 0.45;
  }

  /* ── Code panel ─────────────────────────────────────────── */
  .window {
    margin: 0;
    border: 1px solid var(--sl-color-hairline);
    border-radius: var(--lp-radius);
    background: var(--sl-color-bg-inline-code);
    box-shadow:
      0 1px 0 0 hsl(0 0% 100% / 0.05) inset,
      0 24px 60px -34px hsl(0 0% 0% / 0.55);
    overflow: hidden;
  }
  .bar {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0.7rem 0.95rem;
    border-bottom: 1px solid var(--sl-color-hairline);
  }
  .dots {
    display: inline-flex;
    gap: 0.5rem;
  }
  .dots i {
    width: 0.72rem;
    height: 0.72rem;
    border-radius: 50%;
    box-shadow: inset 0 0 0 0.5px hsl(0 0% 0% / 0.2);
  }
  .dots i:nth-child(1) {
    background: #ff5f57;
  }
  .dots i:nth-child(2) {
    background: #febc2e;
  }
  .dots i:nth-child(3) {
    background: #28c840;
  }
  .filename {
    position: absolute;
    left: 50%;
    transform: translateX(-50%);
    font-family: var(--sl-font-mono);
    font-size: 0.78rem;
    color: var(--sl-color-gray-3);
  }
  .copy-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    padding: 0.24rem 0.55rem;
    border: 1px solid var(--sl-color-hairline);
    border-radius: 0.4rem;
    background: var(--sl-color-bg);
    color: var(--sl-color-gray-3);
    font-family: var(--sl-font-mono);
    font-size: 0.72rem;
    cursor: pointer;
    transition:
      border-color 0.15s ease,
      color 0.15s ease;
  }
  .copy-btn:hover {
    border-color: var(--sl-color-gray-4);
    color: var(--sl-color-white);
  }
  .copy-btn.is-copied {
    border-color: color-mix(in srgb, var(--lp-accent) 50%, var(--sl-color-hairline));
    color: var(--lp-accent);
  }
  .copy-btn.is-error {
    border-color: hsl(0 72% 58% / 0.55);
    color: hsl(0 78% 68%);
  }
  .copy-error {
    margin: 0;
    padding: 0.55rem 1.25rem;
    border-bottom: 1px solid var(--sl-color-hairline);
    background: hsl(0 72% 58% / 0.1);
    color: hsl(0 78% 72%);
    font-size: 0.78rem;
    line-height: 1.45;
  }
  :global(:root[data-theme='light']) .copy-btn.is-error,
  :global(:root[data-theme='light']) .copy-error {
    color: hsl(0 68% 42%);
  }

  .code-body {
    overflow-x: auto;
    padding-block: 1.15rem;
  }
  .code-body pre {
    margin: 0;
    padding: 0;
    border: 0 !important;
    background: transparent !important;
    white-space: normal;
  }
  .code-body code {
    display: block;
    font-family: var(--sl-font-mono);
    font-size: 0.78rem;
    line-height: 1.7;
    color: var(--sl-color-gray-1);
    white-space: normal;
  }
  .line {
    display: block;
    padding-inline: 1.3rem;
    white-space: pre;
    min-height: 1.7em;
  }
  .line.is-hl {
    background: color-mix(in srgb, var(--lp-accent) 11%, transparent);
    box-shadow: inset 2px 0 0 0 var(--lp-accent);
    color: var(--sl-color-white);
  }

  /* Lightweight syntax accents compatible with dark & light modes */
  .kw {
    color: var(--lp-accent);
  }
  .str {
    color: hsl(142 52% 62%);
  }
  .fn {
    color: hsl(210 80% 72%);
  }
  .prop {
    color: var(--sl-color-gray-2);
  }
  .tag {
    color: hsl(34 88% 68%);
  }

  :global(:root[data-theme='light']) .str {
    color: hsl(145 58% 30%);
  }
  :global(:root[data-theme='light']) .fn {
    color: hsl(214 72% 40%);
  }
  :global(:root[data-theme='light']) .tag {
    color: hsl(22 80% 42%);
  }

  .window-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    padding: 0.9rem 1.25rem;
    border-top: 1px solid var(--sl-color-hairline);
    background: var(--sl-color-bg);
  }
  .foot-desc {
    margin: 0;
    font-size: 0.85rem;
    line-height: 1.5;
    color: var(--sl-color-gray-3);
  }
  .foot-link {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    flex-shrink: 0;
    font-size: 0.84rem;
    font-weight: 600;
    color: var(--sl-color-white);
    text-decoration: none;
    transition: color 0.15s ease;
  }
  .foot-link svg {
    transition: transform 0.15s ease;
  }
  .foot-link:hover {
    color: var(--lp-accent);
  }
  .foot-link:hover svg {
    transform: translateX(2px);
  }

  @media (max-width: 60rem) {
    .showcase {
      grid-template-columns: minmax(0, 1fr);
    }
    .selector-list {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 0.5rem;
    }
  }
  @media (max-width: 40rem) {
    .selector-list {
      grid-template-columns: minmax(0, 1fr);
    }
    .window-foot {
      flex-direction: column;
      align-items: flex-start;
      gap: 0.6rem;
    }
  }
</style>
