import { redundantCommentProblem, suppressionProblem } from './comment-policy.mjs'

/** @typedef {Parameters<import('oxlint/plugins-dev').RuleTester['run']>[1]} Rule */
/** @typedef {ReturnType<NonNullable<Rule['create']>>} Visitor */

const plugin = {
  meta: { name: 'hono-email' },
  rules: /** @satisfies {Record<string, Rule>} */ ({
    'no-redundant-comments': {
      create(context) {
        return {
          Program() {
            for (const comment of context.sourceCode.getAllComments()) {
              const message = redundantCommentProblem(
                comment.value,
                context.sourceCode.text.slice(comment.range[1]),
              )
              if (message) context.report({ loc: comment.loc, message })
            }
          },
        }
      },
    },
    'no-inline-suppressions': {
      create(context) {
        return {
          Program() {
            for (const comment of context.sourceCode.getAllComments()) {
              const message = suppressionProblem(comment.value, context.filename)
              if (!message) continue
              // A disable range can overlap the delimiters of its own comment.
              const offset = comment.range[0] + 3
              const start = context.sourceCode.getLocFromIndex(offset)
              const end = context.sourceCode.getLocFromIndex(offset + 1)
              context.report({ loc: { start, end }, message })
            }
          },
        }
      },
    },
    'no-html-tag-scan': {
      create(context) {
        const filename = context.filename.replaceAll('\\', '/')
        const inCore = filename.includes('/packages/core/src/')
        const inRepo =
          filename.includes('/packages/') ||
          filename.includes('/docs/') ||
          filename.includes('/examples/') ||
          filename.includes('/runtime-tests/') ||
          filename.includes('/tools/')
        if (
          (!inCore && inRepo) ||
          filename.endsWith('/html-tokenizer.ts') ||
          filename.endsWith('.test.ts') ||
          filename.endsWith('.test.tsx') ||
          filename.endsWith('.type-test.ts')
        ) {
          return {}
        }

        const message =
          'Scan HTML tags with tokenizeHtml from packages/core/src/html-tokenizer.ts. A regex or indexOf tag scan treats ">" inside quotes as markup.'

        /** @param {string} pattern */
        const scansTags = (pattern) => {
          if (pattern.includes('[^>]')) return true
          let outside = ''
          let depth = 0
          for (let index = 0; index < pattern.length; index += 1) {
            const character = pattern[index]
            if (character === '\\') {
              if (depth === 0) outside += character + (pattern[index + 1] ?? '')
              index += 1
              continue
            }
            if (character === '[') depth += 1
            if (depth === 0) outside += character
            if (character === ']' && depth > 0) depth -= 1
          }
          if (
            outside.includes('><') ||
            outside.includes('</') ||
            outside.includes('<\\/') ||
            (outside.includes('<') && outside.includes('\\b'))
          ) {
            return true
          }
          for (let index = 0; index < outside.length; index += 1) {
            if (outside[index] === '<' && /[a-z]/i.test(outside[index + 1] ?? '')) return true
          }
          return false
        }

        /**
         * @param {Parameters<NonNullable<Visitor['NewExpression'] | Visitor['CallExpression']>>[0]} node
         */
        const reportRegExpConstructor = (node) => {
          const pattern = node.arguments[0]
          if (!pattern) return
          if (
            pattern.type === 'Literal' &&
            typeof pattern.value === 'string' &&
            scansTags(pattern.value)
          ) {
            context.report({ node, message })
          }
          if (pattern.type === 'TemplateLiteral') {
            const source = pattern.quasis.map((part) => part.value.cooked ?? '').join('')
            if (scansTags(source)) context.report({ node, message })
          }
        }

        /**
         * @param {unknown} value
         * @returns {string | undefined}
         */
        const regexPattern = (value) => {
          if (typeof value !== 'object' || value === null || !('regex' in value)) return undefined
          const regex = value.regex
          if (typeof regex !== 'object' || regex === null || !('pattern' in regex)) return undefined
          return typeof regex.pattern === 'string' ? regex.pattern : undefined
        }

        return {
          Literal(node) {
            const pattern = regexPattern(node)
            if (pattern !== undefined && scansTags(pattern)) context.report({ node, message })
          },
          NewExpression(node) {
            if (node.callee.type !== 'Identifier' || node.callee.name !== 'RegExp') return
            reportRegExpConstructor(node)
          },
          CallExpression(node) {
            if (node.callee.type === 'Identifier' && node.callee.name === 'RegExp') {
              reportRegExpConstructor(node)
              return
            }
            if (
              node.callee.type !== 'MemberExpression' ||
              node.callee.property.type !== 'Identifier' ||
              node.callee.property.name !== 'indexOf'
            ) {
              return
            }
            const argument = node.arguments[0]
            if (argument?.type !== 'Literal' || typeof argument.value !== 'string') return
            const rest = argument.value.startsWith('<') ? argument.value.slice(1) : ''
            const name = rest.startsWith('/') ? rest.slice(1) : rest
            if (rest !== '' && /^[a-z!]/i.test(name)) context.report({ node: argument, message })
          },
        }
      },
    },
    'no-double-assertions': {
      create(context) {
        /** @param {Parameters<NonNullable<Visitor['TSAsExpression'] | Visitor['TSTypeAssertion']>>[0]} node */
        function check(node) {
          if (
            node.expression.type === 'TSAsExpression' ||
            node.expression.type === 'TSTypeAssertion'
          ) {
            context.report({
              node,
              message: 'Narrow the value instead of chaining type assertions.',
            })
          }
        }
        return { TSAsExpression: check, TSTypeAssertion: check }
      },
    },
    'no-error-message-match': {
      create(context) {
        const filename = context.filename.replaceAll('\\', '/')
        const inCore = filename.includes('/packages/core/src/')
        const inRepo =
          filename.includes('/packages/') ||
          filename.includes('/docs/') ||
          filename.includes('/examples/') ||
          filename.includes('/runtime-tests/') ||
          filename.includes('/tools/')
        if (
          (!inCore && inRepo) ||
          filename.endsWith('.test.ts') ||
          filename.endsWith('.test.tsx') ||
          filename.endsWith('.type-test.ts')
        ) {
          return {}
        }

        const inClassifier = filename.endsWith('/packages/core/src/adapter/utils.ts')
        const allowedPatterns = new Set([
          '^Invalid URL',
          'timed out',
          'ByteString',
          '^Header [\'"].+[\'"] has invalid value',
        ])
        const messageMethods = new Set([
          'includes',
          'indexOf',
          'match',
          'search',
          'startsWith',
          'endsWith',
        ])
        const messageBindings = new Set()
        const message =
          'Do not classify errors by matching error.message. Throw EmailValidationError for errors this package creates. Foreign URL, timeout, and header TypeErrors are classified only by isInvalidUrlTypeError, isTimeoutError, and isInvalidFetchHeaderValue in packages/core/src/adapter/utils.ts.'

        /**
         * @param {unknown} value
         * @returns {object | undefined}
         */
        const nodeOf = (value) => {
          if (typeof value !== 'object' || value === null || !('type' in value)) return undefined
          if (value.type === 'ChainExpression' && 'expression' in value) {
            const inner = value.expression
            if (typeof inner === 'object' && inner !== null && 'type' in inner) return inner
          }
          return value
        }

        /**
         * @param {unknown} value
         * @returns {string | undefined}
         */
        const regexPattern = (value) => {
          const node = nodeOf(value)
          if (node === undefined || node.type !== 'Literal' || !('regex' in node)) return undefined
          const regex = node.regex
          if (typeof regex !== 'object' || regex === null || !('pattern' in regex)) return undefined
          return typeof regex.pattern === 'string' ? regex.pattern : undefined
        }

        /**
         * @param {unknown} value
         * @returns {boolean}
         */
        const isMessageMember = (value) => {
          const node = nodeOf(value)
          if (node === undefined || node.type !== 'MemberExpression') return false
          if (
            !('property' in node) ||
            typeof node.property !== 'object' ||
            node.property === null
          ) {
            return false
          }
          if (!('type' in node.property)) return false
          if (node.property.type === 'Identifier' && 'name' in node.property) {
            return (
              node.property.name === 'message' && !('computed' in node && node.computed === true)
            )
          }
          return (
            'computed' in node &&
            node.computed === true &&
            node.property.type === 'Literal' &&
            'value' in node.property &&
            node.property.value === 'message'
          )
        }

        /**
         * @param {unknown} value
         * @returns {boolean}
         */
        const isMessageRead = (value) => {
          const node = nodeOf(value)
          if (node === undefined) return false
          if (isMessageMember(node)) return true
          return (
            node.type === 'Identifier' &&
            'name' in node &&
            typeof node.name === 'string' &&
            messageBindings.has(node.name)
          )
        }

        return {
          /**
           * @param {Parameters<NonNullable<Visitor['VariableDeclarator']>>[0]} node
           */
          VariableDeclarator(node) {
            if (node.id.type === 'Identifier' && isMessageMember(node.init)) {
              messageBindings.add(node.id.name)
              return
            }
            if (node.id.type !== 'ObjectPattern' || node.init?.type !== 'Identifier') return
            for (const prop of node.id.properties) {
              if (prop.type !== 'Property' || prop.computed || prop.key.type !== 'Identifier')
                continue
              if (prop.key.name !== 'message') continue
              const bound =
                prop.value.type === 'Identifier'
                  ? prop.value.name
                  : prop.value.type === 'AssignmentPattern' && prop.value.left.type === 'Identifier'
                    ? prop.value.left.name
                    : undefined
              if (bound !== undefined) messageBindings.add(bound)
            }
          },
          /**
           * @param {Parameters<NonNullable<Visitor['CallExpression']>>[0]} node
           */
          CallExpression(node) {
            const callee = nodeOf(node.callee)
            if (
              callee === undefined ||
              callee.type !== 'MemberExpression' ||
              !('property' in callee) ||
              typeof callee.property !== 'object' ||
              callee.property === null ||
              !('type' in callee.property) ||
              callee.property.type !== 'Identifier' ||
              !('name' in callee.property) ||
              typeof callee.property.name !== 'string'
            ) {
              return
            }
            const method = callee.property.name
            if (method === 'test' || method === 'exec') {
              if (!isMessageRead(node.arguments[0])) return
              const pattern = regexPattern('object' in callee ? callee.object : undefined)
              if (inClassifier && pattern !== undefined && allowedPatterns.has(pattern)) return
              context.report({ node, message })
              return
            }
            if (
              messageMethods.has(method) &&
              'object' in callee &&
              isMessageRead(callee.object) &&
              !('computed' in callee && callee.computed === true)
            ) {
              context.report({ node, message })
            }
          },
        }
      },
    },
    'no-private-address-parser': {
      create(context) {
        const filename = context.filename.replaceAll('\\', '/')
        const inCore = filename.includes('/packages/core/src/')
        const inRepo =
          filename.includes('/packages/') ||
          filename.includes('/docs/') ||
          filename.includes('/examples/') ||
          filename.includes('/runtime-tests/') ||
          filename.includes('/tools/')
        if (
          (!inCore && inRepo) ||
          filename.endsWith('/adapter/message.ts') ||
          filename.endsWith('.test.ts') ||
          filename.endsWith('.test.tsx') ||
          filename.endsWith('.type-test.ts')
        ) {
          return {}
        }

        const message =
          'Parse addresses with addressToPath from packages/core/src/adapter/message.ts. lastIndexOf("<") drops quoted display names and skips IDNA.'

        return {
          /**
           * @param {Parameters<NonNullable<Visitor['CallExpression']>>[0]} node
           */
          CallExpression(node) {
            const callee = node.callee
            if (callee.type !== 'MemberExpression' || callee.computed) return
            if (callee.property.type !== 'Identifier' || callee.property.name !== 'lastIndexOf') {
              return
            }
            const argument = node.arguments[0]
            if (argument?.type !== 'Literal' || argument.value !== '<') return
            context.report({ node, message })
          },
        }
      },
    },
  }),
}

export default plugin
