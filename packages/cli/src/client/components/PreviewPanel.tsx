/** @jsxImportSource hono/jsx/dom */
import { useEffect, useRef, useState } from 'hono/jsx/dom'
import type { HtmlEscapedString } from 'hono/utils/html'

import {
  applyPreviewColorScheme,
  formatHtmlSize,
  getHtmlByteSize,
  isOverGmailClipLimit,
} from '../utils.js'

export type PreviewTab = 'html' | 'source' | 'text'

type CopyStatus = 'idle' | 'copied' | 'error'

export type PreviewPanelProps = {
  tab: PreviewTab
  onSwitchTab: (tab: PreviewTab) => void
  mobile: boolean
  onSetMobile: (mobile: boolean) => void
  previewDark: boolean
  onSetPreviewDark: (dark: boolean) => void
  html: string
  text: string
  error: string | null
  warnings: string[]
  warningsOpen: boolean
  onToggleWarnings: () => void
}

export function PreviewPanel({
  tab,
  onSwitchTab,
  mobile,
  onSetMobile,
  previewDark,
  onSetPreviewDark,
  html,
  text,
  error,
  warnings,
  warningsOpen,
  onToggleWarnings,
}: PreviewPanelProps): HtmlEscapedString | Promise<HtmlEscapedString> {
  const [copyStatus, setCopyStatus] = useState<CopyStatus>('idle')
  const copyTimerRef = useRef<number | null>(null)
  const hasWarnings = warnings.length > 0
  const htmlBytes = getHtmlByteSize(html)
  const overLimit = isOverGmailClipLimit(htmlBytes)
  const previewSrcdoc = applyPreviewColorScheme(html, previewDark)

  const clearCopyTimer = () => {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = null
    }
  }

  useEffect(() => clearCopyTimer, [])

  const scheduleCopyReset = (ms: number) => {
    clearCopyTimer()
    copyTimerRef.current = window.setTimeout(() => {
      copyTimerRef.current = null
      setCopyStatus('idle')
    }, ms)
  }

  const handleCopySource = () => {
    if (!html) return
    if (typeof navigator === 'undefined' || !navigator.clipboard) {
      setCopyStatus('error')
      scheduleCopyReset(3000)
      return
    }
    void navigator.clipboard
      .writeText(html)
      .then(() => {
        setCopyStatus('copied')
        scheduleCopyReset(1500)
      })
      .catch(() => {
        setCopyStatus('error')
        scheduleCopyReset(3000)
      })
  }

  const copyLabel =
    copyStatus === 'copied'
      ? 'Copied!'
      : copyStatus === 'error'
        ? 'Copy failed — select and copy manually'
        : 'Copy HTML'

  return (
    <div class="preview-panel">
      <div class="preview-tabs">
        <button
          class={'tab-btn' + (tab === 'html' ? ' active' : '')}
          onClick={() => onSwitchTab('html')}
        >
          HTML
        </button>
        <button
          class={'tab-btn' + (tab === 'source' ? ' active' : '')}
          onClick={() => onSwitchTab('source')}
        >
          HTML Source
        </button>
        <button
          class={'tab-btn' + (tab === 'text' ? ' active' : '')}
          onClick={() => onSwitchTab('text')}
        >
          Plain Text
        </button>

        <div class="preview-controls">
          <div class="width-toggle" style={{ display: tab === 'html' ? '' : 'none' }}>
            <button
              class={'width-btn' + (!mobile ? ' active' : '')}
              onClick={() => onSetMobile(false)}
            >
              Desktop
            </button>
            <button
              class={'width-btn' + (mobile ? ' active' : '')}
              onClick={() => onSetMobile(true)}
            >
              Mobile
            </button>
          </div>
          <div class="scheme-toggle" style={{ display: tab === 'html' ? '' : 'none' }}>
            <button
              class={'width-btn' + (!previewDark ? ' active' : '')}
              onClick={() => onSetPreviewDark(false)}
            >
              Light
            </button>
            <button
              class={'width-btn' + (previewDark ? ' active' : '')}
              onClick={() => onSetPreviewDark(true)}
            >
              Dark
            </button>
          </div>
          {html && (
            <span
              class={'size-badge' + (overLimit ? ' over-limit' : '')}
              title={
                overLimit
                  ? `${htmlBytes.toLocaleString()} bytes — exceeds Gmail 102 KB clip limit`
                  : `${htmlBytes.toLocaleString()} bytes (Gmail 102 KB clip limit)`
              }
            >
              {formatHtmlSize(htmlBytes)}
            </span>
          )}
        </div>
      </div>

      {error && <div class="preview-error">{error}</div>}

      <div
        class={'preview-content' + (mobile ? ' mobile' : '') + (previewDark ? ' dark' : '')}
        style={{ display: tab === 'html' ? '' : 'none' }}
      >
        {html ? (
          <iframe
            srcdoc={previewSrcdoc}
            title="preview"
            sandbox=""
            style={{ colorScheme: previewDark ? 'dark' : 'light' }}
          />
        ) : (
          <div class="empty-state">No preview</div>
        )}
      </div>

      <div class="source-view" style={{ display: tab === 'source' ? '' : 'none' }}>
        <div class="source-toolbar">
          <button
            type="button"
            class={
              'copy-btn' +
              (copyStatus === 'copied' ? ' copied' : copyStatus === 'error' ? ' error' : '')
            }
            onClick={handleCopySource}
            disabled={!html}
          >
            {copyLabel}
          </button>
        </div>
        <pre class="source-content">
          <code>{html || 'No HTML content'}</code>
        </pre>
      </div>

      <pre class="text-content" style={{ display: tab === 'text' ? '' : 'none' }}>
        {text || 'No text content'}
      </pre>

      <div class="warnings-panel" style={{ display: hasWarnings ? '' : 'none' }}>
        <button
          type="button"
          class="warnings-header"
          onClick={onToggleWarnings}
          aria-expanded={warningsOpen}
        >
          <span>Warnings</span>
          <span class="warnings-badge">{warnings.length}</span>
          <span class="warnings-arrow">{warningsOpen ? '▾' : '▸'}</span>
        </button>
        <div class="warnings-list" style={{ display: warningsOpen ? '' : 'none' }}>
          {warnings.map((warning, i) => (
            <p key={i}>{warning}</p>
          ))}
        </div>
      </div>
    </div>
  )
}
