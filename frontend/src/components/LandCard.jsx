import { useRef } from 'react'
import { ipfsGatewayUrl } from '../config/ipfs'

export function LandCard({
  land,
  chainState,
  pending,
  transactionsDisabled = false,
  ipfsCid,
  isUploadingImage,
  uploadError,
  onLandImageSelected,
  onBuy,
  onSell,
}) {
  const fileInputRef = useRef(null)
  const buyPending = pending?.action === 'buy' && pending.landId === land.tokenId
  const sellPending = pending?.action === 'sell' && pending.landId === land.tokenId
  const imageUrl = ipfsCid ? ipfsGatewayUrl(ipfsCid) : ''
  const loading = !chainState || chainState.loading
  const priceDisplay = loading
    ? '…'
    : `${chainState?.priceLabel ?? '—'} ETH`
  const ownerDisplay = loading
    ? '…'
    : chainState?.exists && chainState?.owner
      ? chainState.owner
      : 'Not minted'

  const handleFileChange = (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (file) {
      onLandImageSelected(land.tokenId, file)
    }
  }

  return (
    <article className="land-card">
      <h2 className="land-id">{land.id}</h2>
      <p className="land-token">Token ID: {land.tokenId}</p>

      <div className="land-ipfs">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="land-ipfs__input"
          onChange={handleFileChange}
          aria-label={`Upload image for ${land.id}`}
        />
        <button
          type="button"
          className="land-ipfs__btn"
          onClick={() => fileInputRef.current?.click()}
          disabled={Boolean(isUploadingImage)}
        >
          {isUploadingImage ? 'Uploading…' : 'Upload image (IPFS)'}
        </button>
        {uploadError && (
          <p className="land-ipfs__error" role="alert">
            {uploadError}
          </p>
        )}
        {ipfsCid && (
          <>
            <p className="land-ipfs__cid" title={ipfsCid}>
              <span className="land-ipfs__cid-label">IPFS:</span>{' '}
              <code>{ipfsCid}</code>
            </p>
            <div className="land-ipfs__preview">
              <img src={imageUrl} alt={`Land ${land.id} upload`} loading="lazy" />
            </div>
          </>
        )}
      </div>

      {chainState?.error && (
        <p className="land-ipfs__error" role="alert">
          {chainState.error}
        </p>
      )}
      <dl className="land-details">
        <div>
          <dt>Price</dt>
          <dd>{priceDisplay}</dd>
        </div>
        <div>
          <dt>Owner</dt>
          <dd className="land-owner" title={ownerDisplay}>
            {ownerDisplay}
          </dd>
        </div>
      </dl>
      <div className="land-actions">
        <button
          type="button"
          onClick={() => onBuy(land.tokenId)}
          disabled={
            !!pending ||
            transactionsDisabled ||
            loading ||
            !chainState?.exists ||
            chainState?.priceWei === 0n
          }
        >
          {buyPending
            ? 'Buying…'
            : `Buy (${loading ? '…' : `${chainState?.priceLabel ?? '—'} ETH`})`}
        </button>
        <button
          type="button"
          onClick={() => onSell(land.tokenId)}
          disabled={!!pending || transactionsDisabled}
        >
          {sellPending ? 'Selling…' : 'Sell'}
        </button>
      </div>
    </article>
  )
}
