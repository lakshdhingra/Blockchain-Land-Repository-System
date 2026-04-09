import { BrowserProvider } from 'ethers'
import { useCallback, useEffect, useState } from 'react'
import {
  HARDHAT_LOCAL_CHAIN_ID,
  formatNetworkLabel,
  isHardhatLocalChain,
} from '../constants/networks'

/**
 * Reads wallet chain id only. {@link isHardhatLocal} is true only for Hardhat (31337).
 *
 * @param {{ walletConnected: boolean }} opts
 */
export function useHardhatNetwork({ walletConnected }) {
  const [chainId, setChainId] = useState(null)

  const refreshChainId = useCallback(async () => {
    if (typeof window === 'undefined' || !window.ethereum) {
      setChainId(null)
      return
    }
    try {
      const provider = new BrowserProvider(window.ethereum)
      const net = await provider.getNetwork()
      setChainId(Number(net.chainId))
    } catch {
      setChainId(null)
    }
  }, [])

  useEffect(() => {
    if (typeof window === 'undefined') return undefined

    const t = window.setTimeout(() => {
      void refreshChainId()
    }, 0)

    const eth = window.ethereum
    if (!eth) {
      return () => window.clearTimeout(t)
    }

    const onChainChanged = (hexChainId) => {
      setChainId(Number.parseInt(String(hexChainId), 16))
    }
    eth.on('chainChanged', onChainChanged)
    return () => {
      window.clearTimeout(t)
      eth.removeListener('chainChanged', onChainChanged)
    }
  }, [refreshChainId])

  useEffect(() => {
    if (typeof window === 'undefined' || !walletConnected) return undefined
    const t = window.setTimeout(() => {
      void refreshChainId()
    }, 0)
    return () => window.clearTimeout(t)
  }, [walletConnected, refreshChainId])

  const isHardhatLocal = isHardhatLocalChain(chainId)
  const networkLabel = formatNetworkLabel(chainId)

  return {
    chainId,
    isHardhatLocal,
    networkLabel,
    hardhatChainId: HARDHAT_LOCAL_CHAIN_ID,
    refreshChainId,
  }
}
