import { describe, expect, test } from 'bun:test'

import { buildCssArtifact } from './artifact'

describe('buildCssArtifact', () => {
  test('resolves source priority before media promotion and logical property expansion', () => {
    const css =
      '.x{padding-inline:1px!important;padding-left:2px;@media (min-width:600px){color:red!important;color:blue}}'
    const artifact = buildCssArtifact({ css })
    expect(artifact.inlineStylesByClass.x?.['padding-left']).toBe('1px !important')
    expect(artifact.headCssByClass.x).toBe('@media (min-width:600px){.x{color:red !important}}')
  })

  test('builds class-indexed declarations and selector metadata in CSS order', () => {
    expect(
      buildCssArtifact({
        css: `
.plain { color: red; padding-inline: 1rem; }
.plain { color: blue; }
.sm\\:plain { @media (width >= 40rem) { margin-block: 0.5rem; } }
.hover\\:plain:hover { color: red; }
.parent > .child { color: white; }
.before\\:plain::before { content: "x"; }
`,
      }),
    ).toEqual({
      classes: ['plain', 'sm:plain', 'hover:plain', 'parent', 'child', 'before:plain'],
      inlineStylesByClass: {
        plain: { color: 'blue', 'padding-left': '16px', 'padding-right': '16px' },
      },
      inlineStyleOrderByClass: {
        plain: { color: 1, 'padding-left': 0, 'padding-right': 0 },
      },
      headCssByClass: {
        'sm:plain':
          '@media (min-width:640px){.sm\\:plain{margin-top:8px !important;margin-bottom:8px !important}}',
        'hover:plain': '.hover-plain:hover{color:red !important}',
      },
      headRules: [
        {
          classToken: 'sm:plain',
          pseudo: '',
          mediaQuery: '(min-width:640px)',
          declarations: { 'margin-top': '8px', 'margin-bottom': '8px' },
        },
        {
          classToken: 'hover:plain',
          pseudo: ':hover',
          mediaQuery: undefined,
          declarations: { color: 'red' },
        },
      ],
      renamedClasses: { 'hover:plain': 'hover-plain' },
      droppedClasses: ['child', 'before:plain'],
    })
  })

  test('compacts CSS without splitting quoted text, escaped classes or nested functions', () => {
    const artifact = buildCssArtifact({
      css: String.raw`/* banner */ @layer utilities {
        .w-1\/2 {
          font-family: 'Open Sans', Arial, sans-serif;
          background-image: url("https://example.com/a;b.png");
          content: "x, y; !important";
          padding-inline: 1rem /* gap */ 2rem ! /* flag */ IMPORTANT;
          width: calc(100% - 2rem);
        }
        @media screen and (max-width: 600px) {
          .sm\:card { color: rgb(15 23 42 / 100%); }
        }
      }`,
    })
    expect(artifact.inlineStylesByClass['w-1/2']).toEqual({
      'font-family': '"Open Sans",Arial,sans-serif',
      'background-image': 'url(https://example.com/a;b.png)',
      content: '"x, y; !important"',
      'padding-left': '16px !important',
      'padding-right': '32px !important',
      width: 'calc(100% - 32px)',
    })
    expect(artifact.headCssByClass['sm:card']).toBe(
      '@media screen and (max-width:600px){.sm\\:card{color:#0f172a !important}}',
    )
  })

  test('resolves theme and property variables before normalizing declarations', () => {
    const artifact = buildCssArtifact({
      css: `
@property --brand { initial-value: rgb(15 23 42); }
@layer theme { :root { --gap: 1.25rem; } }
.card { color: var(--brand); padding-inline: var(--gap); }
`,
    })

    expect(artifact.inlineStylesByClass).toEqual({
      card: { color: '#0f172a', 'padding-left': '20px', 'padding-right': '20px' },
    })
    expect(artifact.inlineStyleOrderByClass).toEqual({
      card: { color: 1, 'padding-left': 1, 'padding-right': 1 },
    })
  })
})
