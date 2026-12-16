import type {
  EmailAdapter,
  EmailAttachmentLimits,
  EmailDkimOptions,
  EmailSendOptions,
  SendEmailReceipt,
} from '../index'

/**
 * SMTP TLS mode. `true` maps to `on`, `false` maps to `off`, and `'starttls'` upgrades after EHLO.
 *
 * @example
 * ```ts
 * const secure: SmtpSecureTransport = 'starttls'
 * ```
 */
export type SmtpSecureTransport = 'off' | 'on' | 'starttls'

/**
 * Host and port used by an SMTP connector.
 *
 * @property hostname - SMTP server host name.
 * @property port - SMTP server port.
 *
 * @example
 * ```ts
 * const address: SmtpSocketAddress = { hostname: 'smtp.example.com', port: 587 }
 * ```
 */
export type SmtpSocketAddress = {
  hostname: string
  port: number
}

/**
 * TLS security options passed to socket connectors.
 *
 * @property ca - Custom Certificate Authority (CA) certificate(s).
 * @property rejectUnauthorized - Whether to reject unauthorized server certificates.
 *
 * @example
 * ```ts
 * const tls: SmtpTlsOptions = { rejectUnauthorized: true }
 * ```
 */
export type SmtpTlsOptions = {
  ca?: string | Uint8Array | Array<string | Uint8Array>
  rejectUnauthorized?: boolean
}

/**
 * Connection options passed from `SmtpTransport` to a runtime connector.
 *
 * @property secureTransport - Resolved SMTP TLS mode.
 * @property tls - Optional TLS security options.
 *
 * @example
 * ```ts
 * const options: SmtpConnectorOptions = { secureTransport: 'starttls' }
 * ```
 */
export type SmtpConnectorOptions = {
  secureTransport: SmtpSecureTransport
  tls?: SmtpTlsOptions
}

/**
 * Runtime-neutral SMTP socket shape used by connectors.
 *
 * @property readable - Incoming bytes from the SMTP server.
 * @property writable - Outgoing bytes to the SMTP server.
 * @property opened - Optional promise that resolves when the socket is open.
 * @property closed - Optional promise that resolves when the socket is closed.
 * @property startTls - Optional STARTTLS upgrade hook.
 * @property close - Optional close hook.
 *
 * @example
 * ```ts
 * const socket: SmtpSocket = {
 *   readable,
 *   writable,
 *   close: () => connection.close(),
 * }
 * ```
 */
export type SmtpSocket = {
  readable: ReadableStream<Uint8Array>
  writable: WritableStream<Uint8Array>
  opened?: Promise<unknown>
  closed?: Promise<void>
  startTls?: () => SmtpSocket | Promise<SmtpSocket>
  close?: () => Promise<void> | void
}

/**
 * Runtime-specific socket connector used by `SmtpTransport`.
 *
 * @property connect - Opens an SMTP socket for the given address and options.
 *
 * @example
 * ```ts
 * const connector: SmtpConnector = {
 *   connect(address, options) {
 *     return openSocket(address, options)
 *   },
 * }
 * ```
 */
export type SmtpConnector = {
  connect(
    address: SmtpSocketAddress,
    options: SmtpConnectorOptions,
  ): SmtpSocket | Promise<SmtpSocket>
}

/**
 * SMTP authentication configuration.
 *
 * @property type - Authentication mechanism (`'plain'`, `'login'`, or `'xoauth2'`). When omitted, PLAIN is used, or LOGIN if the server offers only LOGIN.
 * @property username - SMTP username.
 * @property password - SMTP password (used with `plain` or `login`).
 * @property accessToken - OAuth2 access token or token provider function (used with `xoauth2`).
 *
 * @example
 * ```ts
 * const auth: SmtpAuth = {
 *   type: 'xoauth2',
 *   username: 'user@example.com',
 *   accessToken: async () => fetchToken(),
 * }
 * ```
 */
export type SmtpAuth =
  | {
      type?: 'plain'
      username: string
      password: string
    }
  | {
      type: 'login'
      username: string
      password: string
    }
  | {
      type: 'xoauth2'
      username: string
      accessToken: string | (() => string | Promise<string>)
    }

/**
 * Behavior when one or more recipients are rejected during the SMTP `RCPT TO` phase.
 *
 * - `'deliver-accepted'` (default): Proceed with `DATA` for accepted recipients. Rejected recipients are returned in `rejected`.
 * - `'reject-all'`: Send `RSET` and abort the transaction if any recipient is rejected. No email is sent. The failed receipt keeps every `RCPT TO` 250 on `accepted` and every refusal on `rejected`.
 *
 * @example
 * ```ts
 * const policy: SmtpRecipientRejectionPolicy = 'reject-all'
 * ```
 */
export type SmtpRecipientRejectionPolicy = 'deliver-accepted' | 'reject-all'

/**
 * Options for creating an `SmtpTransport`.
 *
 * @property connector - Runtime-specific socket connector.
 * @property hostname - SMTP server host name. Optional if `url` is provided.
 * @property port - SMTP server port. Optional if `url` is provided.
 * @property url - `smtp://` or `smtps://` connection URL to configure hostname, port, secure mode, and auth credentials.
 * @property secure - TLS mode. `true` uses implicit TLS, `'starttls'` upgrades after EHLO.
 * @property auth - Optional SMTP authentication.
 * @property dkim - Default DKIM signing options, overridden by per-send or legacy per-message settings.
 * @property clientName - EHLO/HELO client name.
 * @property connectionTimeout - Connection timeout in milliseconds.
 * @property greetingTimeout - Greeting timeout in milliseconds.
 * @property socketTimeout - SMTP response timeout in milliseconds.
 * @property limits - Attachment limits.
 * @property pool - SMTP connection pool settings.
 * @property tls - Custom TLS security options.
 * @property recipientRejectionPolicy - Policy when one or more recipients are rejected during `RCPT TO`. Defaults to `'deliver-accepted'`.
 *
 * @example
 * ```ts
 * const transport = new SmtpTransport({
 *   connector,
 *   url: 'smtp://user:pass@smtp.example.com:587',
 *   pool: { maxConnections: 5, idleTimeout: 30_000 },
 * })
 * ```
 */
export type SmtpTransportOptions = {
  connector: SmtpConnector
  hostname?: string
  port?: number
  url?: string
  secure?: boolean | 'starttls'
  auth?: SmtpAuth
  dkim?: EmailDkimOptions
  clientName?: string
  connectionTimeout?: number
  greetingTimeout?: number
  socketTimeout?: number
  limits?: EmailAttachmentLimits
  pool?: {
    maxConnections?: number
    maxMessages?: number
    idleTimeout?: number
  }
  tls?: SmtpTlsOptions
  recipientRejectionPolicy?: SmtpRecipientRejectionPolicy
}

/**
 * SMTP-specific options for a single `SmtpTransport.send()` call.
 *
 * @property dkim - DKIM signing options for this send. Takes precedence over legacy
 * `message.dkim` and transport defaults. Omit to inherit those settings.
 * @property recipientRejectionPolicy - Policy when one or more recipients are rejected during `RCPT TO`. Overrides transport defaults.
 *
 * @example
 * ```ts
 * const options: SmtpSendOptions = {
 *   dkim: { domainName: 'example.com', keySelector: 'mail', privateKey },
 *   recipientRejectionPolicy: 'reject-all',
 * }
 * await smtp.send(message, options)
 * ```
 */
export type SmtpSendOptions = EmailSendOptions & {
  dkim?: EmailDkimOptions
  recipientRejectionPolicy?: SmtpRecipientRejectionPolicy
}

export type SmtpSendResult = SendEmailReceipt

export type SmtpTransportLike = EmailAdapter<SmtpSendOptions>
