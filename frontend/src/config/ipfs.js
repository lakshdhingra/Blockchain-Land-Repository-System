/** Base URL for resolving CIDs in the browser (no trailing slash). */
const DEFAULT_GATEWAY = 'https://gateway.pinata.cloud/ipfs'

export function getIpfsGatewayBase() {
  const raw = import.meta.env.VITE_IPFS_GATEWAY || DEFAULT_GATEWAY
  return String(raw).replace(/\/$/, '')
}

/**
 * @param {string} cid — IPFS content id (CIDv0 / CIDv1)
 */
export function ipfsGatewayUrl(cid) {
  if (!cid) return ''
  const base = getIpfsGatewayBase()
  const hash = String(cid).trim().replace(/^\//, '')
  return `${base}/${hash}`
}
