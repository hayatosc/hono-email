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

        const inClassifier = filename.endsWith('/adapter/utils.ts')
        const allowedPatterns = new Set([
          '^Invalid URL',
          'timed out',
          'ByteString',
          '^Header [\'"].+[\'"] has invalid value',
        ])
        const messageBindings = new Set()
        const message =
          'Do not classify errors by matching error.message. Throw EmailValidationError for errors this package creates. Foreign URL, timeout, and header TypeErrors are classified only by isInvalidUrlTypeError, isTimeoutError, and isInvalidFetchHeaderValue in packages/core/src/adapter/utils.ts.'

        /**
         * @param {unknown} value
         * @returns {string | undefined}
         */
        const regexPattern = (value) => {
          if (typeof value !== 'object' || value === null || !('type' in value)) return undefined
          if (value.type !== 'Literal' || !('regex' in value)) return undefined
          const regex = value.regex
          if (typeof regex !== 'object' || regex === null || !('pattern' in regex)) return undefined
          return typeof regex.pattern === 'string' ? regex.pattern : undefined
        }

        /**
         * @param {unknown} value
         * @returns {boolean}
         */
        const isMessageMember = (value) => {
          if (typeof value !== 'object' || value === null || !('type' in value)) return false
          if (value.type !== 'MemberExpression' || !('computed' in value) || value.computed) {
            return false
          }
          if (
            !('property' in value) ||
            typeof value.property !== 'object' ||
            value.property === null
          ) {
            return false
          }
          return (
            'type' in value.property &&
            value.property.type === 'Identifier' &&
            'name' in value.property &&
            value.property.name === 'message'
          )
        }

        return {
          /**
           * @param {Parameters<NonNullable<Visitor['VariableDeclarator']>>[0]} node
           */
          VariableDeclarator(node) {
            if (node.id.type === 'Identifier' && isMessageMember(node.init)) {
              messageBindings.add(node.id.name)
            }
          },
          /**
           * @param {Parameters<NonNullable<Visitor['CallExpression']>>[0]} node
           */
          CallExpression(node) {
            const callee = node.callee
            if (callee.type !== 'MemberExpression' || callee.computed) return
            if (callee.property.type !== 'Identifier' || callee.property.name !== 'test') return
            const target = node.arguments[0]
            const readsMessage =
              isMessageMember(target) ||
              (target?.type === 'Identifier' && messageBindings.has(target.name))
            if (!readsMessage) return
            const pattern = regexPattern(callee.object)
            if (inClassifier && pattern !== undefined && allowedPatterns.has(pattern)) return
            context.report({ node, message })
          },
        }
      },
    },
  }),
}

export default plugin
