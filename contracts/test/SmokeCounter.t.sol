// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {SmokeCounter} from "../src/smoke/SmokeCounter.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

interface Vm {
    function expectEmit(bool, bool, bool, bool, address) external;
    function expectRevert(bytes calldata) external;
    function prank(address) external;
}

contract SmokeCounterTest {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    SmokeCounter private counter;

    event CountChanged(uint256 count);

    function setUp() public {
        counter = new SmokeCounter(address(this));
    }

    function testInitialState() public view {
        require(counter.count() == 0 && counter.owner() == address(this), "bad initial state");
    }

    function testAuthorizedIncrementEmitsEvent() public {
        vm.expectEmit(false, false, false, true, address(counter));
        emit CountChanged(1);
        counter.increment();
        require(counter.count() == 1, "increment failed");
    }

    function testUnauthorizedIncrementReverts() public {
        address unauthorized = address(0x1234);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, unauthorized));
        vm.prank(unauthorized);
        counter.increment();
        require(counter.count() == 0, "unauthorized counter change");
    }
}
