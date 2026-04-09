import { useEffect, useState } from 'react'
import { AuthPanel } from './components/AuthPanel'
import { LandCard } from './components/LandCard'
import { NetworkBanner } from './components/NetworkBanner'
import {
  getHardhatDeploymentLoadError,
  getLandMarketplaceAddress,
  getPartitionManagerAddress,
  getPropertyRegistryAddress,
  loadHardhatLocalhostDeployment,
} from './config'
import { DEMO_PARCELS } from './constants/demoLands'
import { useDemoLandsChain } from './hooks/useDemoLandsChain'
import { useHardhatNetwork } from './hooks/useHardhatNetwork'
import { useLandIpfsUploads } from './hooks/useLandIpfsUploads'
import { useLandTransactions } from './hooks/useLandTransactions'
import { usePartitionDemoTx } from './hooks/usePartitionDemoTx'
import { useWallet } from './hooks/useWallet'
import './App.css'

function App() {
  const { address, connectWallet } = useWallet()
  const walletConnected = Boolean(address)

  const { chainId, isHardhatLocal, networkLabel } = useHardhatNetwork({
    walletConnected,
  })

  const hasProvider =
    typeof window !== 'undefined' && Boolean(window.ethereum)

  const [initialized, setInitialized] = useState(false)
  const [deploymentEpoch, setDeploymentEpoch] = useState(0)

  useEffect(() => {
    void loadHardhatLocalhostDeployment().finally(() => {
      setDeploymentEpoch((n) => n + 1)
    })
  }, [])

  const propertyRegistryAddress = getPropertyRegistryAddress()
  const landMarketplaceAddress = getLandMarketplaceAddress()
  const partitionManagerAddress = getPartitionManagerAddress()
  const deploymentLoadError = getHardhatDeploymentLoadError()

  const { pending, buyLand, sellLand } = useLandTransactions({ address })

  const {
    byTokenId,
    bootstrapPending,
    bootstrapError,
    runInitializeDemoLands,
  } = useDemoLandsChain({
    address,
    isHardhatLocal,
    hasProvider,
    chainId,
    initialized,
    setInitialized,
    deploymentEpoch,
  })

  const { cidByTokenId, uploadingTokenId, errorByTokenId, uploadLandImage } =
    useLandIpfsUploads()

  const { partitionPending, runProposePartitionDemo } = usePartitionDemoTx({
    address,
  })

  const showNetworkHint = hasProvider && chainId != null && !isHardhatLocal

  const networkMetaClass =
    !hasProvider || chainId == null
      ? 'network-meta'
      : isHardhatLocal
        ? 'network-meta network-meta--ok'
        : 'network-meta network-meta--warn'

  const fmtAddr = (a) =>
    a ? `${a.slice(0, 6)}…${a.slice(-4)}` : 'not configured'

  return (
    <div className="app">
      <header className="header">
        <h1>Land Registry</h1>
        <AuthPanel />
        <div className="wallet-row">
          {address ? (
            <p className="wallet-address" title={address}>
              Connected: {address}
            </p>
          ) : (
            <button type="button" className="btn-primary" onClick={connectWallet}>
              Connect Wallet
            </button>
          )}
        </div>

        <p className={networkMetaClass}>
          <span className="network-meta__label">Network:</span>{' '}
          {!hasProvider && 'Install MetaMask to detect network'}
          {hasProvider && chainId == null && 'Reading…'}
          {hasProvider && chainId != null && networkLabel}
        </p>

        {deploymentLoadError && deploymentEpoch > 0 && (
          <p className="contract-meta contract-meta--warn" role="alert">
            Could not load <code>/contracts/deployments/localhost/deployment.json</code>:{' '}
            {deploymentLoadError}
          </p>
        )}

        <p className="contract-meta">
          Property registry:{' '}
          <code title={propertyRegistryAddress || undefined}>
            {fmtAddr(propertyRegistryAddress)}
          </code>
        </p>
        <p className="contract-meta">
          Land marketplace (buy/sell):{' '}
          <code title={landMarketplaceAddress || undefined}>
            {fmtAddr(landMarketplaceAddress)}
          </code>
        </p>
        <p className="contract-meta">
          PartitionManager:{' '}
          <code title={partitionManagerAddress || undefined}>
            {fmtAddr(partitionManagerAddress)}
          </code>
        </p>

        <div className="partition-demo-row">
          <button
            type="button"
            className="btn-primary"
            disabled={
              initialized ||
              !address ||
              !landMarketplaceAddress ||
              !propertyRegistryAddress ||
              bootstrapPending ||
              !isHardhatLocal
            }
            onClick={() => void runInitializeDemoLands()}
          >
            {bootstrapPending
              ? 'Confirm in MetaMask…'
              : initialized
                ? 'Demo lands ready'
                : 'Initialize Demo Lands'}
          </button>
          <span className="partition-demo-hint">
            Hardhat (31337) only. Loads addresses from{' '}
            <code>/contracts/deployments/localhost/deployment.json</code>. One tx if demo parcels are
            missing.
          </span>
        </div>

        <div className="partition-demo-row">
          <button
            type="button"
            className="btn-primary"
            disabled={
              !address ||
              partitionPending ||
              !isHardhatLocal ||
              !partitionManagerAddress
            }
            onClick={runProposePartitionDemo}
          >
            {partitionPending ? 'Confirm in MetaMask…' : 'Propose partition (demo)'}
          </button>
          <span className="partition-demo-hint">
            Sends <code>proposePartition</code> with dummy owners, areas, and CIDs (signer required).
          </span>
        </div>
      </header>

      <NetworkBanner visible={showNetworkHint} currentLabel={networkLabel} />

      {bootstrapError && (
        <p className="tx-pending tx-pending--warn" role="alert">
          Demo land bootstrap failed: {bootstrapError}. Use Hardhat (31337) and redeploy if needed.
        </p>
      )}

      {(pending || partitionPending || bootstrapPending) && (
        <p className="tx-pending" role="status">
          {bootstrapPending
            ? 'Initializing demo lands (confirm in wallet if a transaction is required)…'
            : 'Confirm the transaction in your wallet…'}
        </p>
      )}

      <main className="main">
        <h2 className="section-title">Properties</h2>
        <div className="land-grid">
          {DEMO_PARCELS.map((land) => (
            <LandCard
              key={land.id}
              land={land}
              chainState={
                byTokenId[land.tokenId] ?? { loading: true }
              }
              pending={pending}
              transactionsDisabled={bootstrapPending || !isHardhatLocal}
              ipfsCid={cidByTokenId[land.tokenId] ?? null}
              isUploadingImage={uploadingTokenId === land.tokenId}
              uploadError={errorByTokenId[land.tokenId] ?? null}
              onLandImageSelected={uploadLandImage}
              onBuy={buyLand}
              onSell={sellLand}
            />
          ))}
        </div>
      </main>
    </div>
  )
}

export default App
