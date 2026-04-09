import { BrowserProvider } from 'ethers'
import { useCallback, useEffect, useState } from 'react'

export function useWallet() {
  const [address, setAddress] = useState(null)

  const connectWallet = useCallback(async () => {
    if (typeof window === 'undefined' || !window.ethereum) {
      window.alert(
        'MetaMask is not installed. Install the MetaMask extension to connect your wallet.',
      )
      return
    }
    try {
      const provider = new BrowserProvider(window.ethereum)
      await provider.send('eth_requestAccounts', [])
      const signer = await provider.getSigner()
      setAddress(await signer.getAddress())
    } catch (err) {
      console.error(err)
      const code = err?.code ?? err?.info?.error?.code
      if (code === 4001) {
        window.alert('Connection was rejected in MetaMask.')
        return
      }
      const msg = err?.shortMessage || err?.message || String(err)
      window.alert(`Could not connect wallet: ${msg}`)
    }
  }, [])

  useEffect(() => {
    if (typeof window === 'undefined' || !window.ethereum) return

    const eth = window.ethereum
    const provider = new BrowserProvider(eth)

    provider
      .send('eth_accounts', [])
      .then(async (accounts) => {
        if (accounts?.length) {
          const signer = await provider.getSigner()
          setAddress(await signer.getAddress())
        }
      })
      .catch(console.error)

    const onAccountsChanged = (accounts) => {
      setAddress(accounts?.[0] ?? null)
    }

    eth.on('accountsChanged', onAccountsChanged)
    return () => {
      eth.removeListener('accountsChanged', onAccountsChanged)
    }
  }, [])

  return { address, connectWallet }
}
