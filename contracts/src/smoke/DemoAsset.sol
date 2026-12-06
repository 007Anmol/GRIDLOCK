// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/// @notice Fictional asset for the Anvil verifier. Never use for a public settlement.
contract DemoAsset is ERC20, Ownable {
    constructor(address owner) ERC20("GRIDLOCK Demo Credit", "GLD-DEMO") Ownable(owner) {}

    function decimals() public pure override returns (uint8) {
        return 0;
    }

    function mint(address to, uint256 amount) external onlyOwner {
        _mint(to, amount);
    }
}
