import { describe, expect, test } from 'bun:test'

import {
  Body,
  Box,
  Button,
  Card,
  CodeBlock,
  CodeInline,
  Column,
  ColorScheme,
  Conditional,
  Container,
  Flex,
  Grid,
  Head,
  Heading,
  Hr,
  Html,
  Link,
  LinkButton,
  List,
  ListItem,
  Preview,
  Row,
  Section,
  Spacer,
  Text,
} from '.'
import { render } from '../index'

describe('email components', () => {
  test('renders a basic email document with primitives', async () => {
    const { html } = await render(
      <Html lang="ja">
        <Head>
          <title>Welcome</title>
        </Head>
        <Preview>Preview text</Preview>
        <Body>
          <Container>
            <Heading as="h2">Hello</Heading>
            <Text>World</Text>
            <Section>
              <Row>
                <Column>One</Column>
                <Column>Two</Column>
              </Row>
            </Section>
          </Container>
        </Body>
      </Html>,
    )

    expect(html).toContain('<html lang="ja">')
    expect(html).toContain('<title>Welcome</title>')
    expect(html).toContain('Preview text')
    expect(html).toContain('<h2>Hello</h2>')
    expect(html).toContain(
      '<p style="font-size:14px;line-height:24px;margin-top:16px;margin-bottom:16px">World</p>',
    )
    expect(html).toContain('<td>One</td>')
    expect(html).toContain('<td>Two</td>')
  })

  test('renders Button as a link with email-safe defaults', async () => {
    const { html } = await render(
      <Html>
        <Body>
          <Button href="https://example.com" style={{ padding: '12px 20px' }}>
            Start
          </Button>
        </Body>
      </Html>,
    )

    expect(html).toContain('<a href="https://example.com"')
    expect(html).not.toContain('target=')
    expect(html).toContain('mso-padding-alt:0px')
    expect(html).toContain('padding-top:12px')
    expect(html).toContain('padding-right:20px')
    expect(html).toContain('Start')
    expect(html).not.toContain('<button')
  })

  test('LinkButton Outlook spacers add no strict-mode warnings', async () => {
    const { html, warnings } = await render(
      <Html>
        <Body>
          <LinkButton href="https://example.com" target="_self" style={{ padding: '12px 20px' }}>
            Start
          </LinkButton>
        </Body>
      </Html>,
    )

    expect(html).toContain('<!--[if mso]><i style="mso-font-width:')
    expect(warnings.filter((warning) => warning.includes("'hidden'"))).toEqual([])
  })

  test('renders LinkButton as a link with email-safe defaults', async () => {
    const { html } = await render(
      <Html>
        <Body>
          <LinkButton href="https://example.com" style={{ padding: '12px 20px' }}>
            Start
          </LinkButton>
        </Body>
      </Html>,
    )

    expect(html).toContain('<a href="https://example.com"')
    expect(html).not.toContain('target=')
    expect(html).toContain('mso-padding-alt:0px')
    expect(html).toContain('Start')
    expect(html).not.toContain('<button')
  })

  test('renders LinkButton without vml identically without VML markup', async () => {
    const { html } = await render(
      <Html>
        <Body>
          <LinkButton
            href="https://example.com"
            style={{ backgroundColor: '#000000', color: '#ffffff', padding: '12px 20px' }}
          >
            Start
          </LinkButton>
        </Body>
      </Html>,
      { onWarning: 'silent' },
    )

    expect(html).not.toContain('v:roundrect')
    expect(html).not.toContain('<!--[if !mso]><!-->')
    expect(html).toContain('mso-padding-alt:0px')
  })

  test('renders Outlook VML roundrect fallback when vml prop is provided', async () => {
    const result = await render(
      <Html>
        <Body>
          <LinkButton
            href="https://example.com/start?a=1&b=2"
            vml={{ width: 200, height: 44, arcsize: '18%' }}
            style={{
              backgroundColor: '#000000',
              color: '#ffffff',
              borderRadius: '8px',
              fontSize: '14px',
              fontWeight: 'bold',
            }}
          >
            Get Started
          </LinkButton>
        </Body>
      </Html>,
      { onWarning: 'silent' },
    )

    expect(result.html).toContain('<!--[if mso]><v:roundrect')
    expect(result.html).toContain('href="https://example.com/start?a=1&amp;b=2"')
    expect(result.html).toContain('style="height:44px;v-text-anchor:middle;width:200px;"')
    expect(result.html).toContain('arcsize="18%"')
    expect(result.html).toContain('stroke="f"')
    expect(result.html).toContain('fillcolor="#000000"')
    expect(result.html).toContain('<w:anchorlock/><v:textbox inset="0,0,0,0">')
    expect(result.html).toContain(
      '<center style="color:#ffffff;font-size:14px;font-weight:bold">Get Started</center>',
    )
    expect(result.html).toContain('</v:textbox></v:roundrect><![endif]--><!--[if !mso]><!-->')
    expect(result.html).toContain('<a href="https://example.com/start?a=1&amp;b=2"')
    expect(result.html).toContain('<!--<![endif]-->')
    expect(result.warnings).toEqual([])
    // Plain-text extraction excludes hidden MSO payload and keeps the link once.
    expect(result.text.match(/Get Started/g)).toHaveLength(1)
  })

  test('derives VML arcsize from borderRadius and supports stroke options', async () => {
    const { html } = await render(
      <Html>
        <Body>
          <LinkButton
            href="https://example.com"
            vml={{ width: 200, height: 44, strokecolor: '#111827' }}
            style={{ borderRadius: '8px', color: '#111827' }}
          >
            Outline
          </LinkButton>
        </Body>
      </Html>,
      { onWarning: 'silent' },
    )

    expect(html).toContain('arcsize="18%"')
    expect(html).toContain('stroke="t" strokecolor="#111827"')
    expect(html).toContain('filled="f"')
  })

  test('handles multi-value borderRadius, borderColor stroke fallback, arcsize sanitization, and missing runtime href', async () => {
    const { html } = await render(
      <Html>
        <Body>
          <LinkButton
            href="https://example.com"
            vml={{ width: 200, height: 44, stroke: true }}
            style={{ borderRadius: '8px 4px', borderColor: '#334155', color: '#111827' }}
          >
            Multi
          </LinkButton>
          <LinkButton href="https://example.com" vml={{ width: 200, height: 44, arcsize: '20%;' }}>
            Sanitized
          </LinkButton>
        </Body>
      </Html>,
      { onWarning: 'silent' },
    )

    expect(html).toContain('arcsize="18%"')
    expect(html).toContain('stroke="t" strokecolor="#334155"')
    expect(html).toContain('arcsize="20%"')

    // Missing runtime href should reach strict validator instead of throwing TypeError.
    const unsafeProps = { href: '', vml: { width: 200, height: 44 } }
    Reflect.deleteProperty(unsafeProps, 'href')
    let caught: unknown
    try {
      await render(
        <Html>
          <Body>
            <LinkButton {...unsafeProps}>Missing href</LinkButton>
          </Body>
        </Html>,
      )
    } catch (err) {
      caught = err
    }
    if (!(caught instanceof Error)) {
      throw new Error('Expected strict validation error')
    }
    expect(caught.message).not.toContain('Cannot read properties')
  })

  test('renders Link with only the attributes it was given', async () => {
    const { html } = await render(
      <Html>
        <Body>
          <Link href="https://example.com/docs">Docs</Link>
        </Body>
      </Html>,
    )

    expect(html).toContain('<a href="https://example.com/docs">Docs</a>')
  })

  test('renders Hr with default divider styles', async () => {
    const { html } = await render(
      <Html>
        <Body>
          <Hr />
        </Body>
      </Html>,
    )

    expect(html).toContain('<hr style="width:100%;border:none;border-top:1px solid #eaeaea"/>')
  })

  test('renders Box and Spacer layout helpers', async () => {
    const { html } = await render(
      <Html>
        <Body>
          <Box as="td" style={{ padding: '12px' }}>
            Content
          </Box>
          <Spacer height={24} />
        </Body>
      </Html>,
    )

    expect(html).toContain('<td style="padding:12px">Content</td>')
    expect(html).toContain(
      '<div aria-hidden="true" style="font-size:0px;line-height:0px;height:24px;width:100%">',
    )
  })

  test('renders Flex as table-based row layout', async () => {
    const { html } = await render(
      <Html>
        <Body>
          <Flex align="middle" gap={12} justify="center">
            <Text>A</Text>
            <Text>B</Text>
          </Flex>
        </Body>
      </Html>,
    )

    expect(html).toContain('<table border="0" cellPadding="0" cellSpacing="0" role="presentation"')
    expect(html).toContain('align="center"')
    expect(html).toContain('valign="middle"')
    expect(html).toContain('style="font-size:0px;line-height:0px;width:12px" width="12"')
    expect(html).not.toContain('display:flex')
  })

  test('renders Flex as table-based column layout', async () => {
    const { html } = await render(
      <Html>
        <Body>
          <Flex direction="column" gap="8px">
            <Text>A</Text>
            <Text>B</Text>
          </Flex>
        </Body>
      </Html>,
    )

    expect(html).toContain('<td height="8" style="font-size:0px;line-height:0px;height:8px">')
    expect(html).toContain('<td valign="top">')
  })

  test('sizes Flex and Grid gaps in CSS, since width/height attributes read only a number', async () => {
    const row = await render(
      <Flex gap="1.5rem">
        <Text>a</Text>
        <Text>b</Text>
      </Flex>,
    )
    const column = await render(
      <Flex direction="column" gap="2em">
        <Text>a</Text>
        <Text>b</Text>
      </Flex>,
    )
    const grid = await render(
      <Grid columns={2} gap="5%">
        <Text>a</Text>
        <Text>b</Text>
        <Text>c</Text>
      </Grid>,
    )

    expect(row.html).toContain(
      '<td aria-hidden="true" style="font-size:0px;line-height:0px;width:1.5rem"></td>',
    )
    expect(column.html).toContain('<td style="font-size:0px;line-height:0px;height:2em">')
    expect(grid.html).toContain('style="font-size:0px;line-height:0px;width:5%" width="5%"')
  })

  test('renders Grid as a table with fixed column cells and spacer gaps', async () => {
    const { html } = await render(
      <Html>
        <Body>
          <Grid columns={2} gap={16}>
            <Text>One</Text>
            <Text>Two</Text>
            <Text>Three</Text>
          </Grid>
        </Body>
      </Html>,
    )

    expect(html).toContain(
      '<table border="0" cellPadding="0" cellSpacing="0" role="presentation" width="100%"',
    )
    expect(html).toContain('width="50%"')
    expect(html).toContain('style="font-size:0px;line-height:0px;width:16px" width="16"')
    expect(html).toContain(
      'colSpan="3" height="16" style="font-size:0px;line-height:0px;height:16px"',
    )
    expect(html).not.toContain('display:grid')
  })

  test.each([['Grid'], ['Flex']] as const)(
    '%s gives each mapped item a cell and skips false children',
    async (kind) => {
      const items = ['A', 'B', 'C']
      const showExtra = false as boolean
      const { html } = await render(
        <Html>
          <Body>
            {kind === 'Grid' ? (
              <Grid columns={3}>
                {items.map((item) => (
                  <Text>{item}</Text>
                ))}
                {showExtra && <Text>Extra</Text>}
              </Grid>
            ) : (
              <Flex>
                {items.map((item) => (
                  <Text>{item}</Text>
                ))}
                {showExtra && <Text>Extra</Text>}
              </Flex>
            )}
          </Body>
        </Html>,
        { onWarning: 'silent' },
      )

      const cells = html.match(/<td[^>]*>\s*<p/g) ?? []
      expect(cells).toHaveLength(3)
      expect(html).not.toContain('Extra')
    },
  )

  test('sizes Card in CSS when its width is not a plain pixel or percentage', async () => {
    const rem = await render(<Card width="30rem">x</Card>)
    const px = await render(<Card width={600}>x</Card>)
    const percent = await render(<Card>x</Card>)

    expect(rem.html).toContain('role="presentation" style="width:30rem">')
    expect(px.html).toContain('role="presentation" width="600">')
    expect(percent.html).toContain('role="presentation" width="100%">')
  })

  test('renders Card as a bordered table container', async () => {
    const { html } = await render(
      <Html>
        <Body>
          <Card borderColor="#d1d5db" padding={20}>
            <Text>Inside</Text>
          </Card>
        </Body>
      </Html>,
    )

    expect(html).toContain(
      '<table border="0" cellPadding="0" cellSpacing="0" role="presentation" width="100%"',
    )
    expect(html).toContain(
      '<td style="background-color:#ffffff;border:1px solid #d1d5db;padding:20px">',
    )
    expect(html).toContain('Inside')
  })

  test('renders code components with email-safe defaults', async () => {
    const { html } = await render(
      <Html>
        <Body>
          <Text>
            Run <CodeInline>bun test</CodeInline>
          </Text>
          <CodeBlock>{'const ok = true'}</CodeBlock>
        </Body>
      </Html>,
    )

    expect(html).toContain('<code style="background-color:#f3f4f6')
    expect(html).toContain('bun test</code>')
    expect(html).toContain('<pre style="background-color:#f3f4f6')
    expect(html).toContain('const ok = true</pre>')
  })

  test('renders List and ListItem with spacing defaults', async () => {
    const { html } = await render(
      <Html>
        <Body>
          <List marker="decimal" ordered>
            <ListItem>First</ListItem>
            <ListItem style={{ marginBottom: 0 }}>Second</ListItem>
          </List>
        </Body>
      </Html>,
    )

    expect(html).toContain('<ol style="margin:16px 0;padding-left:24px;list-style-type:decimal">')
    expect(html).toContain(
      '<li style="font-size:14px;line-height:24px;margin-bottom:8px">First</li>',
    )
    expect(html).toContain(
      '<li style="font-size:14px;line-height:24px;margin-bottom:0px">Second</li>',
    )
  })

  test.each([
    ['mso', { mso: true }, '<!--[if mso]>', '<![endif]-->'],
    ['notMso', { notMso: true }, '<!--[if !mso]><!-->', '<!--<![endif]-->'],
  ] as const)(
    'keeps a %s branch in one comment when children emit their own conditionals',
    async (_name, props, open, close) => {
      const { html } = await render(
        <Html>
          <Body>
            <Conditional {...props}>
              <LinkButton href="https://example.com">Plain</LinkButton>
              <LinkButton href="https://example.com" vml={{ width: 200, height: 40 }}>
                VML
              </LinkButton>
              <Text>Branch only</Text>
            </Conditional>
          </Body>
        </Html>,
        { onWarning: 'silent' },
      )
      const body = html.slice(html.indexOf('<body>') + '<body>'.length, html.indexOf('</body>'))

      expect(body.startsWith(open)).toBe(true)
      expect(body.endsWith(close)).toBe(true)
      const inner = body.slice(open.length, -close.length)
      expect(inner).not.toContain('<!--')
      expect(inner).not.toContain('-->')
      expect(inner).toContain('Branch only')
    },
  )

  test('renders Outlook conditional content', async () => {
    const { html } = await render(
      <Html>
        <Body>
          <Conditional>
            <table>
              <tbody>
                <tr>
                  <td>Only Outlook</td>
                </tr>
              </tbody>
            </table>
          </Conditional>
          <Conditional notMso>
            <Text>Not Outlook</Text>
          </Conditional>
        </Body>
      </Html>,
    )

    expect(html).toContain('<!--[if mso]><table>')
    expect(html).toContain('<td>Only Outlook</td>')
    expect(html).toContain('<![endif]-->')
    expect(html).toContain('<!--[if !mso]><!-->')
    expect(html).toContain('Not Outlook')
    expect(html).toContain('<!--<![endif]-->')
  })

  test('renders ColorScheme metadata for Head', async () => {
    const { html } = await render(
      <Html>
        <Head>
          <ColorScheme colorScheme="light" />
        </Head>
      </Html>,
    )

    expect(html).toContain('<meta name="color-scheme" content="light"/>')
    expect(html).toContain('<meta name="supported-color-schemes" content="light"/>')
    expect(html).toContain(
      '<style>:root { color-scheme: light; supported-color-schemes: light; }</style>',
    )
  })

  test('applies Heading margin shorthand props', async () => {
    const { html } = await render(
      <Html>
        <Body>
          <Heading as="h3" mx={12} mt="8">
            Hello
          </Heading>
        </Body>
      </Html>,
    )

    expect(html).toContain(
      '<h3 style="margin-left:12px;margin-right:12px;margin-top:8px">Hello</h3>',
    )
  })

  test('Preview counts text in nested JSX elements for padding', async () => {
    const { html } = await render(
      <Html>
        <Body>
          <Preview>
            <span>Your</span> <span>receipt</span>
          </Preview>
        </Body>
      </Html>,
    )

    expect(html).toContain('Your')
    expect(html).toContain('receipt')
    // Preview pads the hidden preview text to ~200 characters so clients render
    // the intended preview snippet. The padding includes zero-width joiners and
    // other invisible whitespace characters.
    expect(html).toContain('\u200c')
    expect(html).toContain('\ufeff')
  })
})

describe('string style props', () => {
  const renderHtml = async (element: Parameters<typeof render>[0]): Promise<string> =>
    (await render(element, { doctype: false, strict: false })).html

  test('Text keeps a string style and reads its margin', async () => {
    const html = await renderHtml(<Text style="color:red;margin:0">a</Text>)
    expect(html).toContain('color:red')
    expect(html).toContain('margin-top:0;margin-right:0;margin-bottom:0;margin-left:0')
  })

  test('Heading and Hr keep a string style', async () => {
    expect(await renderHtml(<Heading style="color:red">b</Heading>)).toBe(
      '<h1 style="color:red">b</h1>',
    )
    expect(await renderHtml(<Hr style="border-top-color:red" />)).toContain(
      'border-top:1px solid #eaeaea;border-top-color:red',
    )
  })

  test('LinkButton reads padding from a string style', async () => {
    const html = await renderHtml(
      <LinkButton href="https://example.com" style="padding:12px 20px;background-color:#000">
        Go
      </LinkButton>,
    )
    expect(html).toContain('background-color:#000000')
    expect(html).toContain('padding-top:12px;padding-right:20px')
    expect(html).toContain('mso-text-raise:18px')
  })

  test('vendor-prefixed and custom properties survive the string parse', async () => {
    expect(
      await renderHtml(<Heading style="-webkit-text-size-adjust:none;--gap:4px">c</Heading>),
    ).toBe('<h1 style="-webkit-text-size-adjust:none;--gap:4px">c</h1>')
  })

  test('Heading without styles writes no empty style attribute', async () => {
    expect(await renderHtml(<Heading as="h2">d</Heading>)).toBe('<h2>d</h2>')
  })
})
