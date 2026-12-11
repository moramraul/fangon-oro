export interface User {
  id: string
  hasPassword: boolean
  hasGoogle: boolean
  passwordPromptSeen: boolean
  name: string
  avatar?: string
  email: string
  role: 'USER' | 'ADMIN'
  isActive: boolean
}
export interface EditionSummary {
  id: string
  name: string
  number: number
  status: 'open' | 'closed'
  opensAt: string
  expectedEndsAt: string
  closedAt: string | null
  resultsPublished?: boolean
}
export interface GalaEntry {
  id: string
  slot: number
  position: number
  name: string
  points: number
}

export interface Gala {
  edition: EditionSummary
  status: 'HIDDEN' | 'REVEALING' | 'COMPLETE'
  totalParticipants: number
  totalBatches: number
  currentBatch: number
  revealedCount: number
  nextRevealAt: string | null
  resultsAvailableAt: string | null
  nextPositions: number[]
  serverNow: string
  ranking: GalaEntry[]
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}
const baseUrl = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '')
const configuredTimeout = Number(import.meta.env.VITE_API_TIMEOUT_MS)
export const REQUEST_TIMEOUT_MS =
  Number.isInteger(configuredTimeout) && configuredTimeout >= 1000 && configuredTimeout <= 120000
    ? configuredTimeout
    : 15000
export async function withRequestTimeout<T>(
  run: (signal: AbortSignal) => Promise<T>,
  parent?: AbortSignal,
): Promise<T> {
  const controller = new AbortController()
  const abort = () => controller.abort()
  if (parent?.aborted) abort()
  else parent?.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(abort, REQUEST_TIMEOUT_MS)
  try {
    return await run(controller.signal)
  } finally {
    clearTimeout(timer)
    parent?.removeEventListener('abort', abort)
  }
}

export async function request<T>(
  path: string,
  options: RequestInit = {},
  token?: string,
): Promise<T> {
  let response: Response
  try {
    const fetchResponse = (signal: AbortSignal) =>
      fetch(`${baseUrl}${path}`, {
        ...options,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...options.headers,
        },
        signal,
      })
    response = options.signal
      ? await fetchResponse(options.signal)
      : await withRequestTimeout(fetchResponse)
  } catch {
    throw new Error(
      'No podemos conectar con el servidor. Comprueba tu conexión e inténtalo de nuevo.',
    )
  }
  if (!response.ok) {
    if (response.status === 429) {
      const seconds = Number(response.headers.get('Retry-After'))
      const wait =
        Number.isFinite(seconds) && seconds > 0
          ? ` Espera ${Math.ceil(seconds / 60)} ${seconds <= 60 ? 'minuto' : 'minutos'} antes de volver a probar.`
          : ' Espera unos minutos antes de volver a probar.'
      throw new ApiError(429, `Demasiados intentos.${wait}`)
    }
    if (path === '/auth/reset-password' && response.status === 400) {
      throw new ApiError(400, 'El enlace no es válido o ha caducado. Solicita uno nuevo.')
    }
    const messages: Record<number, string> = {
      400: 'Revisa los datos. La contraseña debe tener entre 8 y 100 caracteres.',
      401: 'El correo o la contraseña no son correctos. Vuelve a intentarlo.',
      403: ['/auth/login', '/auth/google'].includes(path)
        ? 'Tu cuenta está desactivada. Contacta con un administrador para activarla.'
        : 'No tienes permisos para realizar esta operación.',
      409: 'Ya existe una cuenta con este correo. Inicia sesión.',
    }
    if (path === '/auth/google' && response.status === 401) {
      throw new ApiError(
        401,
        'No hemos podido verificar tu cuenta de Google. Prueba de nuevo o entra con tu contraseña.',
      )
    }
    throw new ApiError(
      response.status,
      messages[response.status] ||
        'El servidor no ha podido completar la operación. Inténtalo de nuevo.',
    )
  }
  const body = await response.text()
  return (body.trim() ? JSON.parse(body) : null) as T
}
