import { API_BASE, APP_ID, STORAGE_KEYS } from './config.js'

export async function checkPremium() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.PREMIUM)
  return data[STORAGE_KEYS.PREMIUM] === true
}

export async function getInstallId() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.INSTALL_ID)
  return data[STORAGE_KEYS.INSTALL_ID] || null
}

// 로그인·결제는 결제 백엔드의 account.html에서 한다 (Google 로그인 → 이 설치를 계정에 연결 → 결제).
// installId는 URL 조각(#)으로 넘긴다 — 조각은 서버로 전송되지 않아 로그나 Referer에 남지 않는다.
async function openAccountPage(plan) {
  const installId = await getInstallId()
  if (!installId) throw new Error('Install ID not found')

  const params = new URLSearchParams({ installId, app: APP_ID })
  if (plan) params.set('plan', plan)
  await chrome.tabs.create({ url: `${API_BASE}/account.html#${params.toString()}` })
}

/** Pro 결제. 로그인 페이지를 거쳐 결제로 이어진다 (구독은 Google 계정에 연결된다). */
export function openCheckout(plan = 'monthly') {
  return openAccountPage(plan)
}

/** 결제 없이 로그인만. 재설치했거나 다른 기기에서 Pro를 되찾을 때 쓴다. */
export function openSignIn() {
  return openAccountPage(null)
}

/** 로그아웃: 이 설치와 계정의 연결을 끊는다. 구독 자체는 계정에 그대로 남는다. */
export async function signOut() {
  const installId = await getInstallId()
  if (!installId) throw new Error('Install ID not found')

  const res = await fetch(`${API_BASE}/api/account-unlink`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ installId })
  })
  if (!res.ok) throw new Error('Failed to sign out')

  return refreshStatus()
}

export async function refreshStatus() {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type: 'check-status' }, (response) => {
      resolve({
        premium: response?.premium ?? false,
        planType: response?.planType ?? null,
        expiresAt: response?.expiresAt ?? null,
        status: response?.status ?? null,
        accountEmail: response?.accountEmail ?? null
      })
    })
  })
}
