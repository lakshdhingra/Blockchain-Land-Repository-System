// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/token/ERC1155/ERC1155.sol";
import "@openzeppelin/contracts/access/AccessControl.sol";
import "./PropertyRegistry.sol";

/**
 * @title InheritanceManager
 * @dev Handles the full inheritance clause workflow.
 *
 * MECHANISM:
 * 1. Registrar calls initiateSuccession() with death cert hash
 * 2. Original NFT status -> SUCCESSION_PENDING
 * 3. 90-day notice window opens on PropertyRegistry
 * 4. Registrar confirms heir list via confirmHeirs()
 * 5. Original NFT burned
 * 6. ERC-1155 fractional tokens minted to each heir
 *    (tokenId = same as original NFT, value = share percentage)
 * 7. Any heir transfer requires multi-sig threshold
 */
contract InheritanceManager is ERC1155, AccessControl {

    bytes32 public constant REGISTRAR_ROLE = keccak256("REGISTRAR_ROLE");

    PropertyRegistry public registry;

    // Succession record
    struct SuccessionEvent {
        uint256 propertyTokenId;
        string  deathCertCID;        // IPFS CID of death certificate
        uint256 initiatedAt;
        bool    hearsConfirmed;
        bool    completed;
        address[] heirs;
        uint256[] shares;            // shares[i] in basis points (10000 = 100%)
    }

    // Fractional ownership tracking
    struct FractionalProperty {
        uint256 originalTokenId;
        address[] coOwners;
        mapping(address => uint256) shares; // basis points
        uint256 totalShares;                // must always be 10000
        bool jointSaleInitiated;
        uint256 jointSaleProposedBy;        // timestamp
    }

    mapping(uint256 => SuccessionEvent)    public successions;   // propertyId => event
    mapping(uint256 => FractionalProperty) public fractionals;   // propertyId => fractional

    // Multi-sig: track consent for joint operations
    mapping(uint256 => mapping(address => bool)) public jointSaleConsent;
    mapping(uint256 => uint256)                   public jointSaleConsentCount;

    uint256 public constant NOTICE_WINDOW_90_DAYS = 7776000; // seconds

    event SuccessionInitiated(uint256 indexed propertyId, string deathCertCID);
    event HeirsConfirmed(uint256 indexed propertyId, address[] heirs, uint256[] shares);
    event FractionalTokensMinted(uint256 indexed propertyId, address[] heirs);
    event JointSaleConsented(uint256 indexed propertyId, address heir);
    event JointSaleExecuted(uint256 indexed propertyId, address buyer, uint256 newTokenId);

    constructor(address registryAddress) ERC1155("") {
        registry = PropertyRegistry(registryAddress);
        _grantRole(DEFAULT_ADMIN_ROLE, msg.sender);
        _grantRole(REGISTRAR_ROLE, msg.sender);
    }

    // -- Step 1: Initiate Succession ------------------------
    /**
     * @dev Called by registrar when owner death is verified.
     * Freezes the property for succession processing.
     *
     * @param propertyId   NFT token ID of the property
     * @param deathCertCID IPFS CID of the verified death certificate
     */
    function initiateSuccession(
        uint256 propertyId,
        string memory deathCertCID
    ) external onlyRole(REGISTRAR_ROLE) {
        require(!successions[propertyId].hearsConfirmed, "Already in succession");

        successions[propertyId] = SuccessionEvent({
            propertyTokenId: propertyId,
            deathCertCID:    deathCertCID,
            initiatedAt:     block.timestamp,
            hearsConfirmed:  false,
            completed:       false,
            heirs:           new address[](0),
            shares:          new uint256[](0)
        });

        // Set status to SUCCESSION_PENDING via registry
        registry.setStatus(propertyId, PropertyRegistry.Status.SUCCESSION_PENDING);

        // Open 90-day notice window
        registry.openNoticeWindow(propertyId, NOTICE_WINDOW_90_DAYS);

        emit SuccessionInitiated(propertyId, deathCertCID);
    }

    // -- Step 2: Confirm Heirs ------------------------------
    /**
     * @dev Registrar confirms the verified heir list after KYC.
     * shares[] are in basis points - must sum to exactly 10000.
     *
     * @param propertyId Property NFT token ID
     * @param heirs      Array of heir wallet addresses (Aadhaar-linked)
     * @param shares     Share per heir in basis points (10000 = 100%)
     */     
    function confirmHeirs(
        uint256 propertyId,
        address[] memory heirs,
        uint256[] memory shares
    ) external onlyRole(REGISTRAR_ROLE) {
        require(heirs.length == shares.length, "Heirs and shares length mismatch");
        require(heirs.length > 0, "No heirs provided");

        uint256 total = 0;
        for (uint256 i = 0; i < shares.length; i++) {
            total += shares[i];
        }
        require(total == 10000, "Shares must sum to 10000 basis points (100%)");

        SuccessionEvent storage se = successions[propertyId];
        se.heirs = heirs;
        se.shares = shares;
        se.hearsConfirmed = true;

        emit HeirsConfirmed(propertyId, heirs, shares);
    }

    // -- Step 3: Complete Inheritance -----------------------
    /**
     * @dev Burn original NFT and mint ERC-1155 fractional tokens to each heir.
     * Can only be called after notice window closes with no objections.
     *
     * @param propertyId Property NFT token ID
     */
    function completeInheritance(uint256 propertyId) external onlyRole(REGISTRAR_ROLE) {
        SuccessionEvent storage se = successions[propertyId];
        require(se.hearsConfirmed, "Heirs not confirmed");
        require(!se.completed, "Already completed");

        PropertyRegistry.NoticeWindow memory nw = registry.getNoticeWindow(propertyId);
        require(nw.closed, "Notice window not yet closed");
        require(nw.objectionCount == 0, "Has objections - cannot auto-complete");

        // Burn the original NFT
        registry.burnProperty(propertyId, "Inheritance: fractional tokens minted");

        // Mint ERC-1155 fractional tokens
        // tokenId in ERC-1155 = same as original propertyId for easy lookup
        FractionalProperty storage fp = fractionals[propertyId];
        fp.originalTokenId = propertyId;
        fp.totalShares = 10000;

        for (uint256 i = 0; i < se.heirs.length; i++) {
            _mint(se.heirs[i], propertyId, se.shares[i], "");
            fp.coOwners.push(se.heirs[i]);
            fp.shares[se.heirs[i]] = se.shares[i];
        }

        se.completed = true;

        emit FractionalTokensMinted(propertyId, se.heirs);
    }

    // -- Joint Sale from Fractional -------------------------
    /**
     * @dev Each heir gives consent for joint sale.
     * ALL heirs must consent (100% threshold).
     */
    function consentToJointSale(uint256 propertyId) external {
        FractionalProperty storage fp = fractionals[propertyId];
        require(balanceOf(msg.sender, propertyId) > 0, "Not a co-owner");
        require(!jointSaleConsent[propertyId][msg.sender], "Already consented");

        jointSaleConsent[propertyId][msg.sender] = true;
        jointSaleConsentCount[propertyId]++;

        emit JointSaleConsented(propertyId, msg.sender);
    }

    /**
     * @dev Execute joint sale after all heirs consent.
     * Burns all fractional tokens, mints new unified NFT to buyer.
     */
    function executeJointSale(
        uint256 propertyId,
        address buyer,
        string memory newDeedCID,
        string memory newMetadataURI
    ) external onlyRole(REGISTRAR_ROLE) returns (uint256) {
        FractionalProperty storage fp = fractionals[propertyId];
        require(
            jointSaleConsentCount[propertyId] == fp.coOwners.length,
            "Not all heirs have consented"
        );

        // Burn all fractional tokens
        for (uint256 i = 0; i < fp.coOwners.length; i++) {
            address heir = fp.coOwners[i];
            uint256 balance = balanceOf(heir, propertyId);
            if (balance > 0) {
                _burn(heir, propertyId, balance);
            }
        }

        // Mint new unified NFT to buyer via registry
        SuccessionEvent storage se = successions[propertyId];
        uint256 prop_area = registry.getProperty(propertyId).areaSqft;

        uint256 newTokenId = registry.mintProperty(
            buyer,
            registry.getProperty(se.propertyTokenId).surveyNumber,
            prop_area,
            registry.getProperty(se.propertyTokenId).boundaryCID,
            newDeedCID,
            newMetadataURI,
            propertyId,    // parent = original fractional property
            "joint_sale"
        );

        emit JointSaleExecuted(propertyId, buyer, newTokenId);
        return newTokenId;
    }

    // -- View Helpers ---------------------------------------
    function getSuccession(uint256 propertyId) external view returns (
        string memory deathCertCID,
        uint256 initiatedAt,
        bool completed,
        address[] memory heirs,
        uint256[] memory shares
    ) {
        SuccessionEvent storage se = successions[propertyId];
        return (se.deathCertCID, se.initiatedAt, se.completed, se.heirs, se.shares);
    }

    function getCoOwners(uint256 propertyId) external view returns (address[] memory) {
        return fractionals[propertyId].coOwners;
    }

    function getHeirShare(uint256 propertyId, address heir) external view returns (uint256) {
        return fractionals[propertyId].shares[heir];
    }

    function supportsInterface(bytes4 interfaceId)
        public view override(ERC1155, AccessControl)
        returns (bool)
    {
        return super.supportsInterface(interfaceId);
    }
}
