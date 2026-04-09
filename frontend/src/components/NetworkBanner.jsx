import { HARDHAT_LOCAL_CHAIN_ID } from '../constants/networks'

export function NetworkBanner({ visible, currentLabel }) {
  if (!visible) return null

  return (
    <div className="network-banner network-banner--hint" role="status">
      <p className="network-banner__text">
        Current network: <strong>{currentLabel}</strong>. Switch to Hardhat network (chain id{' '}
        {HARDHAT_LOCAL_CHAIN_ID}). Select it manually in MetaMask — this app does not change your
        network.
      </p>
    </div>
  )
}
