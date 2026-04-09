// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/token/ERC721/IERC721.sol";

interface IPropertyRegistryMint {
    function mintProperty(
        address to,
        string calldata surveyNumber,
        uint256 areaSqft,
        string calldata boundaryCID,
        string calldata deedCID,
        string calldata metadataURI,
        uint256 parentTokenId,
        string calldata acquisitionType
    ) external returns (uint256);

    function registrarApproveMarketplace(uint256 tokenId, address marketplace) external;
}

/**
 * @title LandMarketplace
 * @dev Listings + buy. `ensureDemoLands` mints token 1 & 2 on PropertyRegistry (via REGISTRAR_ROLE
 * granted to this contract), lists them, and registrar-approves this contract for transfers.
 */
contract LandMarketplace {
    IERC721 public immutable propertyRegistry;
    address public immutable demoSeller;

    mapping(uint256 => uint256) public landPrices;

    event Listed(uint256 indexed tokenId, uint256 priceWei);
    event Delisted(uint256 indexed tokenId);
    event Sold(uint256 indexed tokenId, address indexed seller, address indexed buyer, uint256 priceWei);

    constructor(address registry_, address demoSeller_) {
        propertyRegistry = IERC721(registry_);
        demoSeller = demoSeller_;
    }

    function _tokenExists(uint256 id) internal view returns (bool) {
        try propertyRegistry.ownerOf(id) returns (address owner) {
            return owner != address(0);
        } catch {
            return false;
        }
    }

    /**
     * @notice Idempotent demo bootstrap: mints NFTs 1 & 2 if missing, sets prices, approves marketplace.
     * Callable by any address (pays gas). Registry must have granted REGISTRAR_ROLE to this contract.
     */
    function ensureDemoLands() external {
        IPropertyRegistryMint reg = IPropertyRegistryMint(address(propertyRegistry));

        if (!_tokenExists(1)) {
            uint256 id = reg.mintProperty(
                demoSeller,
                "DL-DEMO-001",
                5000,
                "ipfs://boundary-1",
                "ipfs://deed-1",
                "ipfs://meta-demo",
                0,
                "sale"
            );
            require(id == 1, "LandMarketplace: need fresh registry for demo token 1");
        }
        if (!_tokenExists(2)) {
            uint256 id2 = reg.mintProperty(
                demoSeller,
                "DL-DEMO-002",
                4000,
                "ipfs://boundary-2",
                "ipfs://deed-2",
                "ipfs://meta-demo",
                0,
                "sale"
            );
            require(id2 == 2, "LandMarketplace: expected demo token id 2");
        }

        if (landPrices[1] == 0) {
            landPrices[1] = 2.5 ether;
            emit Listed(1, landPrices[1]);
        }
        if (landPrices[2] == 0) {
            landPrices[2] = 1.8 ether;
            emit Listed(2, landPrices[2]);
        }

        if (propertyRegistry.getApproved(1) != address(this)) {
            reg.registrarApproveMarketplace(1, address(this));
        }
        if (propertyRegistry.getApproved(2) != address(this)) {
            reg.registrarApproveMarketplace(2, address(this));
        }
    }

    function setLandPrice(uint256 landId, uint256 priceWei) external {
        address owner_;
        try propertyRegistry.ownerOf(landId) returns (address o) {
            owner_ = o;
        } catch {
            revert("LandMarketplace: land does not exist (ownerOf failed)");
        }
        require(owner_ == msg.sender, "LandMarketplace: not token owner");
        landPrices[landId] = priceWei;
        emit Listed(landId, priceWei);
    }

    function getLandPrice(uint256 landId) external view returns (uint256) {
        return landPrices[landId];
    }

    function buyLand(uint256 landId) external payable {
        uint256 price = landPrices[landId];
        require(price > 0, "LandMarketplace: land is not for sale (listing price is zero)");
        require(msg.value == price, "LandMarketplace: ETH sent must equal getLandPrice(landId) exactly");

        address seller;
        try propertyRegistry.ownerOf(landId) returns (address o) {
            seller = o;
        } catch {
            revert("LandMarketplace: land does not exist (ownerOf reverted)");
        }
        require(seller != address(0), "LandMarketplace: invalid seller address");
        require(seller != msg.sender, "LandMarketplace: buyer cannot be the current owner");

        IERC721 reg = propertyRegistry;
        address approvedAddr = reg.getApproved(landId);
        bool allApproved = reg.isApprovedForAll(seller, address(this));
        require(
            approvedAddr == address(this) || allApproved,
            "LandMarketplace: seller must approve this marketplace (PropertyRegistry.approve(marketplace,landId) or setApprovalForAll(marketplace,true))"
        );

        landPrices[landId] = 0;

        reg.safeTransferFrom(seller, msg.sender, landId);

        (bool sent, ) = payable(seller).call{value: msg.value}("");
        require(sent, "LandMarketplace: ETH transfer to seller failed");

        emit Sold(landId, seller, msg.sender, msg.value);
    }

    function sellLand(uint256 landId) external {
        address owner_;
        try propertyRegistry.ownerOf(landId) returns (address o) {
            owner_ = o;
        } catch {
            revert("LandMarketplace: land does not exist (ownerOf failed)");
        }
        require(owner_ == msg.sender, "LandMarketplace: not token owner");
        landPrices[landId] = 0;
        emit Delisted(landId);
    }
}
