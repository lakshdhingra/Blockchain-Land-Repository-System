import { BrowserProvider } from 'ethers'
import { useCallback, useState } from 'react'
import * as landService from '../services/landService'

function formatError(err) {
  return err?.shortMessage || err?.message || String(err)
}

/**
 * @param {{ address: string | null }} opts
 */
export function useLandTransactions({ address }) {
  const [pending, setPending] = useState(null)

  const runWithSigner = useCallback(
    async (fn) => {
      if (!window.ethereum) {
        window.alert(
          'MetaMask is not installed. Install the MetaMask extension to connect your wallet.',
        )
        return
      }
      if (!address) {
        window.alert('Connect your wallet first.')
        return
      }
      const provider = new BrowserProvider(window.ethereum)
      const signer = await provider.getSigner()
      return fn(signer)
    },
    [address],
  )

  const buyLand = useCallback(
    async (landId) => {
      try {
        await runWithSigner(async (signer) => {
          setPending({ action: 'buy', landId })
          try {
            await landService.buyLand(signer, landId)
          } finally {
            setPending(null)
          }
        })
      } catch (err) {
        setPending(null)
        console.error(err)
        window.alert(`Buy failed: ${formatError(err)}`)
      }
    },
    [runWithSigner],
  )

  const sellLand = useCallback(
    async (landId) => {
      try {
        await runWithSigner(async (signer) => {
          setPending({ action: 'sell', landId })
          try {
            await landService.sellLand(signer, landId)
          } finally {
            setPending(null)
          }
        })
      } catch (err) {
        setPending(null)
        console.error(err)
        window.alert(`Sell failed: ${formatError(err)}`)
      }
    },
    [runWithSigner],
  )

  return { pending, buyLand, sellLand }
}
