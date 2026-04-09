// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import "@openzeppelin/contracts/token/ERC721/extensions/ERC721URIStorage.sol";
import "@openzeppelin/contracts/access/AccessControl.sol";

/**
 * @title PropertyRegistry
 * @dev Core ERC-721 contract representing land parcels as NFTs.
 *
 * MECHANISMS:
 * - Each property is a unique NFT (tokenId)
 * - Stores on-chain metadata: survey number, area, boundary CID, deed CID
 * - Tracks parent NFT (for division tree provenance)
 * - Dispute flag blocks ALL transfers on a frozen property
 * - Only REGISTRAR_ROLE can mint, burn, or clear flags
 * - RULE_ENGINE_ROLE can flag properties (automated)
 */
contract PropertyRegistry is ERC721URIStorage, AccessControl {

    // -- Roles ----------------------------------------------
    bytes32 public constant REGISTRAR_ROLE = keccak256("REGISTRAR_ROLE");
    bytes32 public constant RULE_ENGINE_ROLE = keccak256("RULE_ENGINE_ROLE");

    // -- State ----------------------------------------------
    uint256 private _tokenIdCounter;

    // Property status enum
    enum Status {
        ACTIVE,               // Normal - transfers allowed
        SUCCESSION_PENDING,   // Owner died - no transfers
        NOTICE_PENDING,       // 90-day window open
        JOINT_SALE_PROPOSED,  // Joint sale in progress
        PARTITION_PROPOSED,   // Partition in progress
        FROZEN,               // Flagged - blocked by rule engine
        BURNED                // Destroyed (partition/sale complete)
    }

    // Core property metadata stored on-chain
    struct Property {
        string  surveyNumber;       // e.g. "DL-2024-00451"
        uint256 areaSqft;           // Property area in sqft
        string  boundaryCID;        // IPFS CID of GeoJSON boundary
        string  deedCID;            // IPFS CID of deed document
        uint256 parentTokenId;      // 0 if original; else parent NFT
        uint256[] childTokenIds;    // Child NFTs after partition
        Status  status;             // Current property state
        uint256 registeredAt;       // Block timestamp of registration
        string  acquisitionType;    // "sale" | "partition" | "inheritance"
    }

    // Dispute flag record
    struct DisputeFlag {
        bool    active;
        string  reason;
        uint256 timestamp;
        address flaggedBy;
        string  evidenceCID;        // IPFS CID of flag evidence
    }

    // Notice window record
    struct NoticeWindow {
        uint256 openedAt;
        uint256 duration;           // seconds (90 days = 7776000)
        uint256 objectionCount;
        bool    closed;
    }

    mapping(uint256 => Property)     public properties;
    mapping(uint256 => DisputeFlag)  public disputeFlags;
    mapping(uint256 => NoticeWindow) public noticeWindows;
    mapping(uint256 => address[])    public propertyObjectors; // objectors per token

    // -- Events ---------------------------------------------
    event PropertyMinted(
        uint256 indexed tokenId,
        address indexed owner,
        string surveyNumber,
        uint256 parentTokenId
    );
    event PropertyBurned(uint256 indexed tokenId, string reason);
    event PropertyFlagged(uint256 indexed tokenId, string reason, address flaggedBy);
    event FlagCleared(uint256 indexed tokenId, address clearedBy);
    event StatusChanged(uint256 indexed tokenId, Status oldStatus, Status newStatus);
    event NoticeWindowOpened(uint256 indexed tokenId, uint256 duration);
    event NoticeWindowClosed(uint256 indexed tokenId, uint256 objectionCount);
    event ObjectionRaised(uint256 indexed tokenId, address objector, string evidenceCID);
    event TransferAttemptBlocked(uint256 indexed tokenId, address from, address to, string reason);

    // -- Constructor ----------------------------------------
    constructor() ERC721("DeedChain Property", "DEED") {
        _grantRole(DEFAULT_ADMIN_ROLE, msg.sender);
        _grantRole(REGISTRAR_ROLE, msg.sender);
    }

    // -- Modifiers ------------------------------------------
    modifier notFrozen(uint256 tokenId) {
        require(
            !disputeFlags[tokenId].active,
            "Property frozen: active dispute flag"
        );
        _;
    }

    modifier validStatus(uint256 tokenId, Status required) {
        require(
            properties[tokenId].status == required,
            "Invalid property status for this action"
        );
        _;
    }

    // -- Core: Mint -----------------------------------------
    /**
     * @dev Register a new property as an NFT.
     * Called by registrar when a new property is onboarded.
     *
     * @param to            Owner wallet address
     * @param surveyNumber  Official survey/khasra number
     * @param areaSqft      Area in square feet
     * @param boundaryCID   IPFS CID of GeoJSON boundary file
     * @param deedCID       IPFS CID of registration deed
     * @param metadataURI   Full IPFS URI for ERC-721 metadata JSON
     * @param parentTokenId 0 for original; parent ID for child NFTs
     * @param acquisitionType "sale" | "partition" | "inheritance"
     */
    function mintProperty(
        address to,
        string memory surveyNumber,
        uint256 areaSqft,
        string memory boundaryCID,
        string memory deedCID,
        string memory metadataURI,
        uint256 parentTokenId,
        string memory acquisitionType
    ) external onlyRole(REGISTRAR_ROLE) returns (uint256) {
        _tokenIdCounter++;
        uint256 tokenId = _tokenIdCounter;

        _safeMint(to, tokenId);
        _setTokenURI(tokenId, metadataURI);

        properties[tokenId] = Property({
            surveyNumber:   surveyNumber,
            areaSqft:       areaSqft,
            boundaryCID:    boundaryCID,
            deedCID:        deedCID,
            parentTokenId:  parentTokenId,
            childTokenIds:  new uint256[](0),
            status:         Status.ACTIVE,
            registeredAt:   block.timestamp,
            acquisitionType: acquisitionType
        });

        // If this is a child NFT, link it to parent
        if (parentTokenId > 0) {
            properties[parentTokenId].childTokenIds.push(tokenId);
        }

        emit PropertyMinted(tokenId, to, surveyNumber, parentTokenId);
        return tokenId;
    }

    /**
     * @dev Registrar-only: approve marketplace to transfer `tokenId` (seller is current owner).
     * Used by LandMarketplace.ensureDemoLands so buys can use safeTransferFrom without seller tx.
     */
    function registrarApproveMarketplace(uint256 tokenId, address marketplace) external onlyRole(REGISTRAR_ROLE) {
        address owner = _requireOwned(tokenId);
        _approve(marketplace, tokenId, owner);
    }

    // -- Core: Burn -----------------------------------------
    /**
     * @dev Burn a property NFT (used in partition and joint sale).
     * The property must be ACTIVE or in appropriate state.
     */
    function burnProperty(
        uint256 tokenId,
        string memory reason
    ) external onlyRole(REGISTRAR_ROLE) {
        require(_ownerOf(tokenId) != address(0), "Token does not exist");
        require(!disputeFlags[tokenId].active, "Cannot burn frozen property");

        properties[tokenId].status = Status.BURNED;
        _burn(tokenId);

        emit PropertyBurned(tokenId, reason);
    }

    // -- Core: Transfer Override ----------------------------
    /**
     * @dev Override ERC-721 transfer to enforce dispute flag and status checks.
     * This is the structural freeze mechanism - no code path bypasses this.
     */
    function _update(
        address to,
        uint256 tokenId,
        address auth
    ) internal override(ERC721) returns (address) {
        // Allow minting (from == 0) and burning (to == 0) freely
        if (to != address(0) && _ownerOf(tokenId) != address(0)) {
            // Block if frozen
            if (disputeFlags[tokenId].active) {
                emit TransferAttemptBlocked(
                    tokenId,
                    _ownerOf(tokenId),
                    to,
                    disputeFlags[tokenId].reason
                );
                revert("Property frozen: resolve dispute flag first");
            }
            // Block if status is not ACTIVE
            require(
                properties[tokenId].status == Status.ACTIVE,
                "Property not in transferable state"
            );
        }
            return super._update(to, tokenId, auth);  // only works in OZ v5 ERC721
    }

    // -- Dispute Flag ---------------------------------------
    /**
     * @dev Flag a property - called by rule engine automatically.
     * Immediately blocks all transfers on this token.
     *
     * @param tokenId     Property to flag
     * @param reason      Human-readable flag reason
     * @param evidenceCID IPFS CID of evidence package
     */
    function flagProperty(
        uint256 tokenId,
        string memory reason,
        string memory evidenceCID
    ) external onlyRole(RULE_ENGINE_ROLE) {
        require(_ownerOf(tokenId) != address(0), "Token does not exist");
        require(!disputeFlags[tokenId].active, "Already flagged");

        disputeFlags[tokenId] = DisputeFlag({
            active:      true,
            reason:      reason,
            timestamp:   block.timestamp,
            flaggedBy:   msg.sender,
            evidenceCID: evidenceCID
        });

        Status oldStatus = properties[tokenId].status;
        properties[tokenId].status = Status.FROZEN;

        emit PropertyFlagged(tokenId, reason, msg.sender);
        emit StatusChanged(tokenId, oldStatus, Status.FROZEN);
    }

    /**
     * @dev Clear a dispute flag - called by verified registrar after review.
     */
    function clearFlag(
        uint256 tokenId,
        Status newStatus
    ) external onlyRole(REGISTRAR_ROLE) {
        require(disputeFlags[tokenId].active, "No active flag");

        disputeFlags[tokenId].active = false;
        properties[tokenId].status = newStatus;

        emit FlagCleared(tokenId, msg.sender);
        emit StatusChanged(tokenId, Status.FROZEN, newStatus);
    }

    // -- Status Management ----------------------------------
    function setStatus(
        uint256 tokenId,
        Status newStatus
    ) external onlyRole(REGISTRAR_ROLE) {
        Status old = properties[tokenId].status;
        properties[tokenId].status = newStatus;
        emit StatusChanged(tokenId, old, newStatus);
    }

    // -- Notice Window --------------------------------------
    /**
     * @dev Open a public notice window for a property.
     * @param duration 7776000 = 90 days, 5184000 = 60 days (in seconds)
     */
    function openNoticeWindow(
        uint256 tokenId,
        uint256 duration
    ) external onlyRole(REGISTRAR_ROLE) {
        require(
            noticeWindows[tokenId].openedAt == 0 || noticeWindows[tokenId].closed,
            "Notice window already open"
        );

        noticeWindows[tokenId] = NoticeWindow({
            openedAt:       block.timestamp,
            duration:       duration,
            objectionCount: 0,
            closed:         false
        });

        properties[tokenId].status = Status.NOTICE_PENDING;
        emit NoticeWindowOpened(tokenId, duration);
    }

    /**
     * @dev Raise an objection during the notice window.
     * Any address can call this - represents a claimant submitting evidence.
     */
    function raiseObjection(
        uint256 tokenId,
        string memory evidenceCID
    ) external {
        NoticeWindow storage nw = noticeWindows[tokenId];
        require(!nw.closed, "Notice window is closed");
        require(
            block.timestamp <= nw.openedAt + nw.duration,
            "Notice window has expired"
        );

        nw.objectionCount++;
        propertyObjectors[tokenId].push(msg.sender);

        // Auto-flag if objection raised
        if (!disputeFlags[tokenId].active) {
            disputeFlags[tokenId] = DisputeFlag({
                active:      true,
                reason:      "Objection raised during notice window",
                timestamp:   block.timestamp,
                flaggedBy:   address(this),
                evidenceCID: evidenceCID
            });
            properties[tokenId].status = Status.FROZEN;
            emit PropertyFlagged(tokenId, "Objection during notice window", msg.sender);
        }

        emit ObjectionRaised(tokenId, msg.sender, evidenceCID);
    }

    /**
     * @dev Close notice window after duration expires with no objections.
     */
    function closeNoticeWindow(uint256 tokenId) external onlyRole(REGISTRAR_ROLE) {
        NoticeWindow storage nw = noticeWindows[tokenId];
        require(!nw.closed, "Already closed");
        require(
            block.timestamp >= nw.openedAt + nw.duration,
            "Notice window still open"
        );

        nw.closed = true;
        if (nw.objectionCount == 0) {
            properties[tokenId].status = Status.ACTIVE;
        }

        emit NoticeWindowClosed(tokenId, nw.objectionCount);
    }

    // -- View Helpers ---------------------------------------
    function getProperty(uint256 tokenId) external view returns (Property memory) {
        return properties[tokenId];
    }

    function getDisputeFlag(uint256 tokenId) external view returns (DisputeFlag memory) {
        return disputeFlags[tokenId];
    }

    function getNoticeWindow(uint256 tokenId) external view returns (NoticeWindow memory) {
        return noticeWindows[tokenId];
    }

    function getChildTokenIds(uint256 tokenId) external view returns (uint256[] memory) {
        return properties[tokenId].childTokenIds;
    }

    function isFrozen(uint256 tokenId) external view returns (bool) {
        return disputeFlags[tokenId].active;
    }

    function totalSupply() external view returns (uint256) {
        return _tokenIdCounter;
    }

    // -- Interface Support ----------------------------------
    function supportsInterface(bytes4 interfaceId)
        public view override(ERC721URIStorage, AccessControl)
        returns (bool)
    {
        return super.supportsInterface(interfaceId);
    }
}
