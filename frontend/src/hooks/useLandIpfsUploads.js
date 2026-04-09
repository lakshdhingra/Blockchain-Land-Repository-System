import { useCallback, useState } from 'react'
import { uploadFileToPinata } from '../services/pinata'

/**
 * Temporary in-memory CID map per land token id (no persistence).
 */
export function useLandIpfsUploads() {
  const [cidByTokenId, setCidByTokenId] = useState(() => ({}))
  const [uploadingTokenId, setUploadingTokenId] = useState(null)
  const [errorByTokenId, setErrorByTokenId] = useState(() => ({}))

  const uploadLandImage = useCallback(async (tokenId, file) => {
    if (!file?.type?.startsWith('image/')) {
      window.alert('Please choose an image file (e.g. PNG or JPEG).')
      return
    }

    setUploadingTokenId(tokenId)
    setErrorByTokenId((prev) => ({ ...prev, [tokenId]: null }))

    try {
      const cid = await uploadFileToPinata(file, {
        name: `land-${tokenId}-${file.name || 'image'}`,
      })
      setCidByTokenId((prev) => ({ ...prev, [tokenId]: cid }))
    } catch (err) {
      console.error(err)
      const msg = err?.message || String(err)
      setErrorByTokenId((prev) => ({ ...prev, [tokenId]: msg }))
    } finally {
      setUploadingTokenId(null)
    }
  }, [])

  return {
    cidByTokenId,
    uploadingTokenId,
    errorByTokenId,
    uploadLandImage,
  }
}
