import { z } from "zod"

const nonEmptyString = z.string().trim().min(1)

const webEnvSchema = z.object({
  NEXT_PUBLIC_API_GATEWAY_URL: z.string().trim().url(),
  NEXT_PUBLIC_WS_SRV_URL: z.string().trim().url(),
  NEXT_PUBLIC_CLOUDINARY_URL: nonEmptyString,
  NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET: nonEmptyString,
  NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value === "" ? undefined : value)),
  NEXT_PUBLIC_GA_MEASUREMENT_ID: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value === "" ? undefined : value)),
  NEXT_PUBLIC_GTM_ID: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value === "" ? undefined : value)),
})

const parsed = webEnvSchema.safeParse({
  NEXT_PUBLIC_API_GATEWAY_URL: process.env.NEXT_PUBLIC_API_GATEWAY_URL,
  NEXT_PUBLIC_WS_SRV_URL: process.env.NEXT_PUBLIC_WS_SRV_URL,
  NEXT_PUBLIC_CLOUDINARY_URL: process.env.NEXT_PUBLIC_CLOUDINARY_URL,
  NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET:
    process.env.NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET,
  NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME:
    process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME,
  NEXT_PUBLIC_GA_MEASUREMENT_ID: process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID,
  NEXT_PUBLIC_GTM_ID: process.env.NEXT_PUBLIC_GTM_ID,
})

if (!parsed.success) {
  const details = parsed.error.issues
    .map((issue) => `  - ${issue.path.join(".") || "(root)"}: ${issue.message}`)
    .join("\n")
  throw new Error(`[web2.0/env] Invalid or missing environment variables:\n${details}`)
}

export const webEnv = parsed.data
