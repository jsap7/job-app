export function AppLogo({ className = "app-logo", size = 22 }) {
  return (
    <img
      src="/logo.png"
      alt="Meerko"
      className={className}
      width={size}
      height={size}
      decoding="async"
    />
  );
}
