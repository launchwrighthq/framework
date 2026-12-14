// The landing of a user for whom no page answers `/`: the first page of the sidebar, with the
// history entry replaced, so the Back button does not come back to an empty page.
import { type ReactNode, useEffect } from 'react';
import { useNavigate } from './router.tsx';

export function Landing({ to }: { to: string }): ReactNode {
  const navigate = useNavigate();
  useEffect(() => {
    void navigate(to, { replace: true });
  }, [navigate, to]);
  return null;
}
