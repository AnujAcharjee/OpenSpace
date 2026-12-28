import { webEnv } from "./env"

export const apiGatewayUrl = webEnv.NEXT_PUBLIC_API_GATEWAY_URL

export const healthApiUrl = `${apiGatewayUrl}/api/v1/health`
export const authApiUrl = `${apiGatewayUrl}/api/v1/auth`
export const usersApiUrl = `${apiGatewayUrl}/api/v1/users`
export const roomsApiUrl = `${apiGatewayUrl}/api/v1/rooms`
export const chatApiUrl = `${apiGatewayUrl}/api/v1/chat`
export const pramaanAuthApiUrl = `${apiGatewayUrl}/api/v1/auth/pramaan`
export const googleAuthApiUrl = `${apiGatewayUrl}/api/v1/auth/google`
