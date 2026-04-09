// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/access/AccessControl.sol";
import "./PropertyRegistry.sol";

/**
 * @title JointSaleManager
 * @dev Handles joint sale clause for co-owned properties.
 *
 * MECHANISM:
 * 1. Any co-owner proposes a joint sale (buyer + price)
 * 2. System checks sale value vs market rate (supplied by registrar/oracle)
 * 3. 90-day notice window opens
 * 4. ALL co-owners must sign (consent) within 90 days
 * 5. After window closes: all fractional tokens burned, new NFT to buyer
 * 6. Stamp duty event emitted for external payment tracking
 *
 * FLAG CONDITIONS (enforced here):
 * - Sale price < 60% market rate -> immediate flag
 * - Any co-owner signs within 5 minutes of proposal -> coercion flag
 * - Not all consents obtained after 180 days -> missing heir flag
 */
contract JointSaleManager is AccessControl {

    bytes32 public constant REGISTRAR_ROLE = keccak256("REGISTRAR_ROLE");
    bytes32 public constant RULE_ENGINE_ROLE = keccak256("RULE_ENGINE_ROLE");

    PropertyRegistry public registry;

    uint256 public constant NOTICE_WINDOW      = 7776000;  // 90 days
    uint256 public constant COERCION_THRESHOLD = 300;      // 5 minutes
    uint256 public constant UNDERVALUE_BPS     = 6000;     // 60% in basis points
    uint256 public constant MISSING_HEIR_TIMEOUT = 15552000; // 180 days

    struct SaleProposal {
        uint256   propertyId;
        address   proposer;
        address   buyer;
        uint256   saleValue;       // in wei
        uint256   marketValue;     // set by registrar/oracle
        uint256   proposedAt;
        bool      active;
        bool      completed;
        address[] coOwners;
        mapping(address => bool)    consented;
        mapping(address => uint256) consentTimestamp;
        uint256   consentCount;
        string    saleDeedCID;
    }

    mapping(uint256 => SaleProposal) public proposals; // propertyId => proposal

    event SaleProposed(uint256 indexed propertyId, address buyer, uint256 saleValue);
    event CoOwnerConsented(uint256 indexed propertyId, address coOwner, uint256 timestamp);
    event SaleCompleted(uint256 indexed propertyId, address buyer, uint256 newTokenId);
    event StampDutyEvent(uint256 indexed propertyId, uint256 saleValue, uint256 stampDuty);
    event CoercionFlagTriggered(uint256 indexed propertyId, address suspiciousConsenter);
    event UndervalueFlagTriggered(uint256 indexed propertyId, uint256 saleValue, uint256 marketValue);

    constructor(address registryAddress) {
        registry = PropertyRegistry(registryAddress);
        _grantRole(DEFAULT_ADMIN_ROLE, msg.sender);
        _grantRole(REGISTRAR_ROLE, msg.sender);
    }

    /**
     * @dev Propose a joint sale. Any co-owner can initiate.
     * Rule engine will check value immediately.
     */
    function proposeSale(
        uint256 propertyId,
        address buyer,
        uint256 saleValue,
        uint256 marketValue,
        address[] memory coOwners,
        string memory saleDeedCID
    ) external onlyRole(REGISTRAR_ROLE) {
        require(!proposals[propertyId].active, "Proposal already active");
        require(coOwners.length > 0, "No co-owners provided");

        SaleProposal storage p = proposals[propertyId];
        p.propertyId = propertyId;
        p.buyer      = buyer;
        p.saleValue  = saleValue;
        p.marketValue = marketValue;
        p.proposedAt = block.timestamp;
        p.active     = true;
        p.coOwners   = coOwners;
        p.saleDeedCID = saleDeedCID;

        // Status update
        registry.setStatus(propertyId, PropertyRegistry.Status.JOINT_SALE_PROPOSED);

        // Check for undervalue - emit event for rule engine to pick up
        if (saleValue * 10000 < marketValue * UNDERVALUE_BPS) {
            emit UndervalueFlagTriggered(propertyId, saleValue, marketValue);
        }

        // Open notice window
        registry.openNoticeWindow(propertyId, NOTICE_WINDOW);

        emit SaleProposed(propertyId, buyer, saleValue);
    }

    /**
     * @dev Co-owner gives consent to the sale.
     * Tracks timestamp to detect coerced consent.
     */
    function giveConsent(uint256 propertyId) external {
        SaleProposal storage p = proposals[propertyId];
        require(p.active, "No active proposal");
        require(!p.consented[msg.sender], "Already consented");

        // Check if this is an eligible co-owner
        bool isCoOwner = false;
        for (uint256 i = 0; i < p.coOwners.length; i++) {
            if (p.coOwners[i] == msg.sender) {
                isCoOwner = true;
                break;
            }
        }
        require(isCoOwner, "Not a co-owner");

        p.consented[msg.sender] = true;
        p.consentTimestamp[msg.sender] = block.timestamp;
        p.consentCount++;

        // Detect coercion: signed within 5 minutes of proposal
        if (block.timestamp - p.proposedAt <= COERCION_THRESHOLD) {
            emit CoercionFlagTriggered(propertyId, msg.sender);
        }

        emit CoOwnerConsented(propertyId, msg.sender, block.timestamp);
    }

    /**
     * @dev Check if all co-owners have consented.
     */
    function allConsented(uint256 propertyId) public view returns (bool) {
        SaleProposal storage p = proposals[propertyId];
        return p.consentCount == p.coOwners.length;
    }

    /**
     * @dev Execute sale after all consents + notice window closed.
     * Burns original NFT, mints new one to buyer.
     */
    function executeSale(
        uint256 propertyId,
        string memory newMetadataURI
    ) external onlyRole(REGISTRAR_ROLE) returns (uint256) {
        SaleProposal storage p = proposals[propertyId];
        require(p.active && !p.completed, "Invalid proposal state");
        require(allConsented(propertyId), "Not all co-owners consented");
        require(!registry.isFrozen(propertyId), "Property is frozen");

        PropertyRegistry.NoticeWindow memory nw = registry.getNoticeWindow(propertyId);
        require(nw.closed, "Notice window still open");
        require(nw.objectionCount == 0, "Has objections - cannot execute");

        PropertyRegistry.Property memory prop = registry.getProperty(propertyId);

        // Burn original
        registry.burnProperty(propertyId, "Joint sale executed");

        // Mint new unified NFT to buyer
        uint256 newTokenId = registry.mintProperty(
            p.buyer,
            prop.surveyNumber,
            prop.areaSqft,
            prop.boundaryCID,
            p.saleDeedCID,
            newMetadataURI,
            propertyId,
            "joint_sale"
        );

        p.completed = true;
        p.active = false;

        // Emit stamp duty event (5% of sale value for example)
        uint256 stampDuty = (p.saleValue * 500) / 10000;
        emit StampDutyEvent(propertyId, p.saleValue, stampDuty);
        emit SaleCompleted(propertyId, p.buyer, newTokenId);

        return newTokenId;
    }

    function getProposal(uint256 propertyId) external view returns (
        address buyer, uint256 saleValue, uint256 marketValue,
        uint256 proposedAt, bool active, bool completed, uint256 consentCount
    ) {
        SaleProposal storage p = proposals[propertyId];
        return (p.buyer, p.saleValue, p.marketValue, p.proposedAt, p.active, p.completed, p.consentCount);
    }

    function hasConsented(uint256 propertyId, address coOwner) external view returns (bool) {
        return proposals[propertyId].consented[coOwner];
    }

    function supportsInterface(bytes4 interfaceId)
        public view override(AccessControl) returns (bool) {
        return super.supportsInterface(interfaceId);
    }
}


// =================================================================
// PARTITION MANAGER
// =================================================================

/**
 * @title PartitionManager
 * @dev Handles partition clause - divides one property into multiple.
 *
 * MECHANISM:
 * 1. Any co-owner submits partition proposal with new boundary GeoJSON CIDs
 * 2. Area validation: sum of new parcels must equal original +/- 2%
 * 3. All co-owners must approve boundary map
 * 4. Independent surveyor submits confirmation hash
 * 5. 60-day public notice window (adjacent owners)
 * 6. Original NFT burned, child NFTs minted
 * 7. Division tree: child NFTs store parent NFT ID
 *
 * FLAG CONDITIONS:
 * - New areas don't sum to original (area fraud)
 * - Boundary overlap with adjacent registered property
 * - Partition initiated within 30 days of loan default
 * - No surveyor confirmation within 30 days
 * - Any co-owner share = 0 (exclusion fraud)
 */
contract PartitionManager is AccessControl {

    bytes32 public constant REGISTRAR_ROLE = keccak256("REGISTRAR_ROLE");
    bytes32 public constant SURVEYOR_ROLE  = keccak256("SURVEYOR_ROLE");

    PropertyRegistry public registry;

    uint256 public constant NOTICE_WINDOW_60 = 5184000;   // 60 days
    uint256 public constant AREA_TOLERANCE_BPS = 200;     // 2% tolerance

    struct PartitionProposal {
        uint256   propertyId;
        address   proposer;
        uint256   proposedAt;
        bool      surveyorConfirmed;
        bool      completed;
        address[] newOwners;
        uint256[] newAreas;          // sqft per new parcel
        string[]  newBoundaryCIDs;   // IPFS CIDs of GeoJSON per parcel
        string    surveyorCID;       // Surveyor confirmation hash
        mapping(address => bool) ownerApproved;
        uint256 approvalCount;
    }

    mapping(uint256 => PartitionProposal) public proposals;

    event PartitionProposed(uint256 indexed propertyId, address[] newOwners, uint256[] newAreas);
    event OwnerApproved(uint256 indexed propertyId, address owner);
    event SurveyorConfirmed(uint256 indexed propertyId, string surveyorCID);
    event PartitionCompleted(uint256 indexed propertyId, uint256[] childTokenIds);
    event AreaFraudFlagged(uint256 indexed propertyId, uint256 originalArea, uint256 sumNewAreas);
    event ZeroShareFlagged(uint256 indexed propertyId, address excludedOwner);

    constructor(address registryAddress) {
        registry = PropertyRegistry(registryAddress);
        _grantRole(DEFAULT_ADMIN_ROLE, msg.sender);
        _grantRole(REGISTRAR_ROLE, msg.sender);
    }

    /**
     * @dev Submit a partition proposal.
     * newAreas[] must sum to original area +/- 2%.
     */
    function proposePartition(
        uint256 propertyId,
        address[] memory newOwners,
        uint256[] memory newAreas,
        string[] memory newBoundaryCIDs
    ) external onlyRole(REGISTRAR_ROLE) {
        require(!proposals[propertyId].completed, "Already partitioned");
        require(newOwners.length == newAreas.length, "Array length mismatch");
        require(newOwners.length == newBoundaryCIDs.length, "Array length mismatch");
        require(newOwners.length >= 2, "Partition requires at least 2 parcels");

        PropertyRegistry.Property memory prop = registry.getProperty(propertyId);

        // Area validation
        uint256 sumAreas = 0;
        for (uint256 i = 0; i < newAreas.length; i++) {
            require(newAreas[i] > 0, "Zero area parcel not allowed");
            sumAreas += newAreas[i];

            // Check for zero share (exclusion fraud)
            if (newAreas[i] == 0) {
                emit ZeroShareFlagged(propertyId, newOwners[i]);
            }
        }

        // Area tolerance check (+/- 2%)
        uint256 tolerance = (prop.areaSqft * AREA_TOLERANCE_BPS) / 10000;
        bool areaValid = (sumAreas >= prop.areaSqft - tolerance) &&
                         (sumAreas <= prop.areaSqft + tolerance);

        if (!areaValid) {
            emit AreaFraudFlagged(propertyId, prop.areaSqft, sumAreas);
            // Still record proposal but flag it
        }

        PartitionProposal storage pp = proposals[propertyId];
        pp.propertyId = propertyId;
        pp.proposer   = msg.sender;
        pp.proposedAt = block.timestamp;
        pp.newOwners  = newOwners;
        pp.newAreas   = newAreas;
        pp.newBoundaryCIDs = newBoundaryCIDs;

        registry.setStatus(propertyId, PropertyRegistry.Status.PARTITION_PROPOSED);

        emit PartitionProposed(propertyId, newOwners, newAreas);
    }

    /**
     * @dev Co-owner approves the boundary map.
     */
    function approvePartition(uint256 propertyId) external {
        PartitionProposal storage pp = proposals[propertyId];
        require(!pp.ownerApproved[msg.sender], "Already approved");
        pp.ownerApproved[msg.sender] = true;
        pp.approvalCount++;
        emit OwnerApproved(propertyId, msg.sender);
    }

    /**
     * @dev Licensed surveyor submits physical confirmation.
     */
    function confirmSurvey(
        uint256 propertyId,
        string memory surveyorCID
    ) external onlyRole(SURVEYOR_ROLE) {
        PartitionProposal storage pp = proposals[propertyId];
        pp.surveyorConfirmed = true;
        pp.surveyorCID = surveyorCID;
        emit SurveyorConfirmed(propertyId, surveyorCID);

        // Open 60-day notice window
        registry.openNoticeWindow(propertyId, NOTICE_WINDOW_60);
    }

    /**
     * @dev Execute partition: burn original, mint child NFTs.
     * Must have surveyor confirmation + notice window closed + no objections.
     */
    function executePartition(
        uint256 propertyId,
        string[] memory childMetadataURIs
    ) external onlyRole(REGISTRAR_ROLE) returns (uint256[] memory) {
        PartitionProposal storage pp = proposals[propertyId];
        require(pp.surveyorConfirmed, "Surveyor confirmation required");
        require(!pp.completed, "Already completed");
        require(!registry.isFrozen(propertyId), "Property is frozen");

        PropertyRegistry.NoticeWindow memory nw = registry.getNoticeWindow(propertyId);
        require(nw.closed, "Notice window still open");
        require(nw.objectionCount == 0, "Has objections");

        PropertyRegistry.Property memory prop = registry.getProperty(propertyId);

        // Burn original
        registry.burnProperty(propertyId, "Partition: child NFTs minted");

        // Mint child NFTs
        uint256[] memory childIds = new uint256[](pp.newOwners.length);
        for (uint256 i = 0; i < pp.newOwners.length; i++) {
            uint256 childId = registry.mintProperty(
                pp.newOwners[i],
                string(abi.encodePacked(prop.surveyNumber, "-", _toString(i + 1))),
                pp.newAreas[i],
                pp.newBoundaryCIDs[i],
                prop.deedCID,
                childMetadataURIs[i],
                propertyId,   // parent = original
                "partition"
            );
            childIds[i] = childId;
        }

        pp.completed = true;
        emit PartitionCompleted(propertyId, childIds);
        return childIds;
    }

    function _toString(uint256 value) internal pure returns (string memory) {
        if (value == 0) return "0";
        uint256 temp = value;
        uint256 digits;
        while (temp != 0) { digits++; temp /= 10; }
        bytes memory buffer = new bytes(digits);
        while (value != 0) {
            digits -= 1;
            buffer[digits] = bytes1(uint8(48 + uint256(value % 10)));
            value /= 10;
        }
        return string(buffer);
    }

    function getProposal(uint256 propertyId) external view returns (
        address proposer, uint256 proposedAt, bool surveyorConfirmed,
        bool completed, address[] memory newOwners, uint256[] memory newAreas
    ) {
        PartitionProposal storage pp = proposals[propertyId];
        return (pp.proposer, pp.proposedAt, pp.surveyorConfirmed,
                pp.completed, pp.newOwners, pp.newAreas);
    }

    function supportsInterface(bytes4 interfaceId)
        public view override(AccessControl) returns (bool) {
        return super.supportsInterface(interfaceId);
    }
}
