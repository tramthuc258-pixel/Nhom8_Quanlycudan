const localOrigins = [/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/];

export function allowedOrigins(configured = process.env.CORS_ORIGINS): (string | RegExp)[] {
  const origins = configured?.split(',').map(origin => origin.trim()).filter(Boolean);
  return origins?.length ? origins : localOrigins;
}
