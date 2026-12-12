'use client';

import { logout } from '../api/client';

export function LogoutButton() {
  async function onClick() {
    try {
      await logout();
    } finally {
      window.location.assign('/login');
    }
  }
  return (
    <button type="button" className="link-button" onClick={onClick}>
      Wyloguj
    </button>
  );
}
