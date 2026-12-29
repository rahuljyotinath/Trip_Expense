/** The server answered, and the answer was no. */
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string
  ) {
    super(message)
    this.name = "ApiError"
  }
}

/** The server could not be reached, or did not answer in time. */
export class NetworkError extends Error {
  constructor(message = "Could not reach Tripzy. Check your connection and try again.") {
    super(message)
    this.name = "NetworkError"
  }
}

export function isNetworkError(error: unknown) {
  return error instanceof NetworkError || error instanceof TypeError
}

/** Nothing the person did is wrong: the connection or the server is having trouble. */
export function isServerTrouble(error: unknown) {
  return isNetworkError(error) || (error instanceof ApiError && error.status >= 500)
}

export function errorText(error: unknown, fallback = "That failed. Please try again.") {
  return error instanceof Error && error.message ? error.message : fallback
}
