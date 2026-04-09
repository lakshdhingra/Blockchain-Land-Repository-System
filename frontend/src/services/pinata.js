const PIN_FILE_URL = 'https://api.pinata.cloud/pinning/pinFileToIPFS'

function getPinataAuthHeaders() {
  const jwt = import.meta.env.VITE_PINATA_JWT
  if (jwt) {
    return { Authorization: `Bearer ${jwt}` }
  }
  const key = import.meta.env.VITE_PINATA_API_KEY
  const secret = import.meta.env.VITE_PINATA_SECRET_KEY
  if (key && secret) {
    return {
      pinata_api_key: key,
      pinata_secret_api_key: secret,
    }
  }
  return null
}

/**
 * Upload a file to IPFS via Pinata. Returns the IPFS hash (CID).
 * @param {File} file
 * @param {{ name?: string }} [meta]
 */
export async function uploadFileToPinata(file, meta = {}) {
  const headers = getPinataAuthHeaders()
  if (!headers) {
    throw new Error(
      'Pinata is not configured. Set VITE_PINATA_JWT or VITE_PINATA_API_KEY + VITE_PINATA_SECRET_KEY in .env',
    )
  }

  const formData = new FormData()
  formData.append('file', file)
  if (meta.name) {
    formData.append(
      'pinataMetadata',
      JSON.stringify({ name: meta.name }),
    )
  }

  const res = await fetch(PIN_FILE_URL, {
    method: 'POST',
    headers,
    body: formData,
  })

  const text = await res.text()
  let data
  try {
    data = JSON.parse(text)
  } catch {
    data = { raw: text }
  }

  if (!res.ok) {
    const msg =
      data?.error?.details ||
      data?.error?.reason ||
      data?.error ||
      data?.message ||
      text ||
      res.statusText
    throw new Error(typeof msg === 'string' ? msg : JSON.stringify(msg))
  }

  const cid = data?.IpfsHash
  if (!cid) {
    throw new Error('Pinata response missing IpfsHash')
  }
  return cid
}
