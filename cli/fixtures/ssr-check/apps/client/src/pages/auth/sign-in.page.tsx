import { useLocation } from '@solidjs/router';

function savedTheme(): string | null {
  return localStorage.getItem('theme');
}

export default function SignIn() {
  const location = useLocation();
  return <p data-theme={savedTheme}>{location.pathname}</p>;
}
