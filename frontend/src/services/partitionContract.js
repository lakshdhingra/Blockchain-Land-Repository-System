import { Contract } from 'ethers'
import partitionAbi from '../abi/partitionManager.json'
import { assertHardhatChain } from './landService'
import { getPartitionManagerAddress } from '../config/hardhatDeployment.js'

/**
 * @param {import('ethers').Signer} signer
 */
export function getPartitionContract(signer) {
  const addr = getPartitionManagerAddress()
  if (!addr) {
    throw new Error('PartitionManager address missing from localhost deployment.')
  }
  return new Contract(addr, partitionAbi, signer)
}

/**
 * @param {import('ethers').Signer} signer
 * @param {bigint | number} [propertyId]
 */
export async function proposePartitionWithDummyData(signer, propertyId = 1) {
  await assertHardhatChain(signer)
  const me = await signer.getAddress()
  const secondOwner = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
  const contract = getPartitionContract(signer)
  const tx = await contract.proposePartition(
    propertyId,
    [me, secondOwner],
    [1000n, 2000n],
    ['QmDummyBoundaryA', 'QmDummyBoundaryB'],
  )
  await tx.wait()
  return tx
}
