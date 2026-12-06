// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ClearingHouse} from "../src/ClearingHouse.sol";
import {ApprovalSink} from "../src/ApprovalSink.sol";
import {DemoAsset} from "../src/smoke/DemoAsset.sol";

interface IClearingVm {
    function addr(uint256 key) external returns (address);
    function sign(uint256 key, bytes32 digest) external returns (uint8, bytes32, bytes32);
    function prank(address sender) external;
    function warp(uint256 timestamp) external;
    function expectRevert(bytes4 selector) external;
    function expectPartialRevert(bytes4 selector) external;
}

contract ClearingHouseTest {
    IClearingVm private constant VM = IClearingVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    uint256 private constant RESEARCH_KEY = 101;
    uint256 private constant DATA_KEY = 102;
    uint256 private constant COMPUTE_KEY = 103;
    uint256 private constant RELAY_KEY = 104;
    uint256 private constant SOURCE = 11155111;
    address private constant GOVERNED = address(0x777);
    bytes32 private constant BATCH_ID = keccak256("reference batch");

    DemoAsset private token;
    ApprovalSink private sink;
    ClearingHouse private house;
    address private research;
    address private data;
    address private compute;

    function setUp() public {
        VM.warp(1_000);
        research = VM.addr(RESEARCH_KEY);
        data = VM.addr(DATA_KEY);
        compute = VM.addr(COMPUTE_KEY);
        token = new DemoAsset(address(this));
        sink = new ApprovalSink(GOVERNED, block.chainid, address(0x10));
        house =
            new ClearingHouse(token, SOURCE, GOVERNED, address(sink), VM.addr(RELAY_KEY), address(this), address(this));
        sink.bindDestination(address(house));
        token.mint(research, 2);
        token.mint(data, 3);
        token.mint(compute, 1);
    }

    function testAtomicReferenceSettlementAfterFunding() public {
        (bytes32[] memory ids, ClearingHouse.Transfer[] memory transfers) = _fixture();
        ClearingHouse.BatchTerms memory batch = _batch(BATCH_ID, ids, transfers, 1_120);
        _reserve(batch, ids, transfers, 1);
        VM.expectPartialRevert(ClearingHouse.InsufficientFunds.selector);
        house.executeBatch(batch, ids, transfers);
        require(house.getReservation(BATCH_ID).state == ClearingHouse.BatchState.Reserved);
        require(token.balanceOf(data) == 3 && token.balanceOf(compute) == 1);
        for (uint256 i; i < ids.length; ++i) {
            require(house.getObligation(ids[i]).state == ClearingHouse.ObligationState.Reserved);
        }

        token.mint(research, 18);
        VM.prank(research);
        token.approve(address(house), 20);
        house.executeBatch(batch, ids, transfers);
        require(token.balanceOf(research) == 0 && token.balanceOf(data) == 13 && token.balanceOf(compute) == 11);
        require(token.balanceOf(address(house)) == 0 && token.allowance(research, address(house)) == 0);
        for (uint256 i; i < ids.length; ++i) {
            require(house.getObligation(ids[i]).state == ClearingHouse.ObligationState.Settled);
        }
        VM.expectRevert(ClearingHouse.InvalidBatch.selector);
        house.executeBatch(batch, ids, transfers);
    }

    function testWrongPositionRejectedEvenWithValidAttestation() public {
        (bytes32[] memory ids, ClearingHouse.Transfer[] memory transfers) = _fixture();
        transfers[0].amount = 11;
        transfers[1].amount = 9;
        _reserveExpecting(
            _batch(BATCH_ID, ids, transfers, 1_120), ids, transfers, 1, ClearingHouse.ImbalancedPosition.selector
        );
    }

    function testExclusiveReservationAndExpiredRelease() public {
        (bytes32[] memory ids, ClearingHouse.Transfer[] memory transfers) = _fixture();
        _reserve(_batch(BATCH_ID, ids, transfers, 1_120), ids, transfers, 1);
        bytes32 second = keccak256("second");
        ClearingHouse.BatchTerms memory next = _batch(second, ids, transfers, 1_300);
        _reserveExpecting(next, ids, transfers, 2, ClearingHouse.AlreadyReserved.selector);
        VM.warp(1_120);
        _reserveExpecting(next, ids, transfers, 1, ClearingHouse.NonceUsed.selector);
        _reserve(next, ids, transfers, 2);
        house.releaseExpiredBatch(BATCH_ID, ids);
        require(house.getObligation(ids[0]).batchId == second);
    }

    function testRelayRotationInvalidatesReservedAuthorization() public {
        (bytes32[] memory ids, ClearingHouse.Transfer[] memory transfers) = _fixture();
        ClearingHouse.BatchTerms memory batch = _batch(BATCH_ID, ids, transfers, 1_120);
        _reserve(batch, ids, transfers, 1);
        house.setRelaySigner(VM.addr(105));
        VM.expectRevert(ClearingHouse.InvalidBatch.selector);
        house.executeBatch(batch, ids, transfers);
    }

    function testSourceApprovalRejectsUnauthorizedCallerAndReusedNonce() public {
        VM.expectRevert(ApprovalSink.UnauthorizedAccount.selector);
        sink.approve(1, BATCH_ID, block.chainid, address(house), 1, 1_120);
        VM.prank(GOVERNED);
        sink.approve(1, BATCH_ID, block.chainid, address(house), 1, 1_120);
        require(sink.nonceUsed(1, 1));
        VM.prank(GOVERNED);
        VM.expectRevert(ApprovalSink.NonceUsed.selector);
        sink.approve(1, BATCH_ID, block.chainid, address(house), 1, 1_120);
    }

    function testHtsAssociationRejectsWrongNetwork() public {
        VM.expectRevert(ClearingHouse.AssetAssociationFailed.selector);
        house.associateAsset();
    }

    function testFuzzEqualCycleDischargesWithNoTransfer(uint96 amount) public {
        if (amount == 0) amount = 1;
        bytes32[] memory ids = new bytes32[](2);
        ids[0] = _register(RESEARCH_KEY, DATA_KEY, amount);
        ids[1] = _register(DATA_KEY, RESEARCH_KEY, amount);
        _sort(ids);
        ClearingHouse.Transfer[] memory transfers = new ClearingHouse.Transfer[](0);
        ClearingHouse.BatchTerms memory batch = _batch(BATCH_ID, ids, transfers, 1_120);
        _reserve(batch, ids, transfers, 1);
        house.executeBatch(batch, ids, transfers);
        require(token.balanceOf(research) == 2 && token.balanceOf(data) == 3);
        require(house.getObligation(ids[0]).state == ClearingHouse.ObligationState.Settled);
    }

    function _fixture() private returns (bytes32[] memory ids, ClearingHouse.Transfer[] memory transfers) {
        ids = new bytes32[](3);
        ids[0] = _register(RESEARCH_KEY, DATA_KEY, 100);
        ids[1] = _register(DATA_KEY, COMPUTE_KEY, 90);
        ids[2] = _register(COMPUTE_KEY, RESEARCH_KEY, 80);
        _sort(ids);
        transfers = new ClearingHouse.Transfer[](2);
        transfers[0] = ClearingHouse.Transfer(research, data < compute ? data : compute, 10);
        transfers[1] = ClearingHouse.Transfer(research, data < compute ? compute : data, 10);
    }

    function _sort(bytes32[] memory ids) private pure {
        for (uint256 i; i < ids.length; ++i) {
            for (uint256 j = i + 1; j < ids.length; ++j) {
                if (ids[j] < ids[i]) (ids[i], ids[j]) = (ids[j], ids[i]);
            }
        }
    }

    function _register(uint256 debtorKey, uint256 creditorKey, uint96 amount) private returns (bytes32) {
        ClearingHouse.ObligationTerms memory terms = ClearingHouse.ObligationTerms(
            bytes32(debtorKey),
            bytes32(creditorKey),
            VM.addr(debtorKey),
            VM.addr(creditorKey),
            address(token),
            amount,
            1_000,
            1_000,
            2_000,
            1,
            true
        );
        bytes32 digest = house.obligationHash(terms);
        return house.registerObligation(terms, _sign(debtorKey, digest), _sign(creditorKey, digest));
    }

    function _sign(uint256 key, bytes32 digest) private returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = VM.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    function _batch(bytes32 id, bytes32[] memory ids, ClearingHouse.Transfer[] memory transfers, uint64 expiry)
        private
        view
        returns (ClearingHouse.BatchTerms memory)
    {
        return ClearingHouse.BatchTerms(
            id, address(token), keccak256(abi.encode(ids)), keccak256(abi.encode(transfers)), expiry
        );
    }

    function _reserve(
        ClearingHouse.BatchTerms memory batch,
        bytes32[] memory ids,
        ClearingHouse.Transfer[] memory transfers,
        uint64 nonce
    ) private {
        _reserveExpecting(batch, ids, transfers, nonce, bytes4(0));
    }

    function _reserveExpecting(
        ClearingHouse.BatchTerms memory batch,
        bytes32[] memory ids,
        ClearingHouse.Transfer[] memory transfers,
        uint64 nonce,
        bytes4 expectedError
    ) private {
        ClearingHouse.SettlementAttestation memory attestation = ClearingHouse.SettlementAttestation(
            house.batchHash(batch), SOURCE, GOVERNED, address(sink), BATCH_ID, 0, nonce, batch.expiresAt
        );
        bytes memory signature = _sign(RELAY_KEY, house.attestationHash(attestation));
        if (expectedError != bytes4(0)) VM.expectRevert(expectedError);
        house.reserveBatch(batch, ids, transfers, attestation, signature);
    }
}
