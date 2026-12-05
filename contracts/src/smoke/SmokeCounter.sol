// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/// @notice Development-only Solidity, access control and RPC probe.
contract SmokeCounter is Ownable {
    uint256 public count;

    event CountChanged(uint256 count);

    constructor(address owner) Ownable(owner) {}

    function increment() external onlyOwner {
        count++;
        emit CountChanged(count);
    }
}
