// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface IHtsAssetAssociation {
    function associate() external;
    function isAssociated() external view returns (bool);
}

/// @notice Noncustodial settlement of dual-signed obligations against one fixed asset.
contract ClearingHouse is AccessControl, EIP712, ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 public constant MAX_OBLIGATIONS = 12;
    uint256 public constant MAX_MEMBERS = 6;
    uint256 public constant MAX_TRANSFERS = 5;
    bytes32 public constant EXECUTOR_ROLE = keccak256("EXECUTOR_ROLE");
    bytes32 private constant OBLIGATION_TYPEHASH = keccak256(
        "ObligationTerms(bytes32 debtorId,bytes32 creditorId,address debtor,address creditor,address asset,uint96 amount,uint64 createdAt,uint64 dueAt,uint64 validUntil,uint64 nonce,bool nettingConsent)"
    );
    bytes32 private constant CANCEL_TYPEHASH = keccak256("Cancel(bytes32 obligationId,uint64 expiresAt)");
    bytes32 private constant BATCH_TYPEHASH = keccak256(
        "BatchTerms(bytes32 batchId,address asset,bytes32 obligationIdsHash,bytes32 transfersHash,uint64 expiresAt)"
    );
    bytes32 private constant ATTESTATION_TYPEHASH = keccak256(
        "SettlementAttestation(bytes32 operationHash,uint256 sourceChainId,address sourceAccount,address sourceSink,bytes32 sourceTxHash,uint32 sourceLogIndex,uint64 nonce,uint64 expiresAt)"
    );

    enum ObligationState {
        Missing,
        Active,
        Reserved,
        Settled,
        Cancelled
    }
    enum BatchState {
        Missing,
        Reserved,
        Settled,
        Released
    }

    struct ObligationTerms {
        bytes32 debtorId;
        bytes32 creditorId;
        address debtor;
        address creditor;
        address asset;
        uint96 amount;
        uint64 createdAt;
        uint64 dueAt;
        uint64 validUntil;
        uint64 nonce;
        bool nettingConsent;
    }

    struct ObligationRecord {
        ObligationTerms terms;
        ObligationState state;
        bytes32 batchId;
        uint64 reservedUntil;
    }

    struct Transfer {
        address payer;
        address recipient;
        uint96 amount;
    }

    struct BatchTerms {
        bytes32 batchId;
        address asset;
        bytes32 obligationIdsHash;
        bytes32 transfersHash;
        uint64 expiresAt;
    }

    struct SettlementAttestation {
        bytes32 operationHash;
        uint256 sourceChainId;
        address sourceAccount;
        address sourceSink;
        bytes32 sourceTxHash;
        uint32 sourceLogIndex;
        uint64 nonce;
        uint64 expiresAt;
    }

    struct Reservation {
        bytes32 operationHash;
        bytes32 attestationDigest;
        bytes32 obligationIdsHash;
        uint64 expiry;
        uint64 signerEpoch;
        BatchState state;
    }

    struct Member {
        address wallet;
        bytes32 id;
        int256 expected;
        int256 actual;
        uint256 openingBalance;
    }

    error InvalidTerms();
    error InvalidSignature();
    error NonceUsed();
    error IneligibleObligation();
    error AlreadyReserved();
    error InvalidOrdering();
    error InvalidBatch();
    error InvalidTransfer();
    error ImbalancedPosition();
    error InvalidAttestation();
    error InsufficientFunds(address wallet);
    error TokenDeltaMismatch(address wallet);
    error Paused();
    error AssetAssociationFailed();

    event ObligationRegistered(bytes32 indexed id, address indexed debtor, address indexed creditor);
    event ObligationCancelled(bytes32 indexed id);
    event ObligationDischarged(bytes32 indexed id, bytes32 indexed batchId);
    event BatchReserved(bytes32 indexed batchId, bytes32 indexed operationHash, uint64 nonce, uint64 expiresAt);
    event BatchSettled(bytes32 indexed batchId, bytes32 indexed operationHash);
    event BatchReleased(bytes32 indexed batchId);
    event RelaySignerChanged(address indexed signer, uint64 epoch);
    event PauseChanged(bool paused);

    IERC20 public immutable asset;
    uint256 public immutable sourceChainId;
    address public immutable sourceAccount;
    address public immutable sourceSink;
    address public relaySigner;
    uint64 public signerEpoch = 1;
    bool public paused;
    mapping(address debtor => mapping(uint64 nonce => bool used)) public debtorNonceUsed;
    mapping(uint64 nonce => bool used) public nonceUsed;
    mapping(bytes32 id => ObligationRecord record) private obligations;
    mapping(bytes32 batchId => Reservation reservation) private reservations;

    constructor(
        IERC20 token,
        uint256 source,
        address account,
        address sink,
        address signer,
        address executor,
        address admin
    ) EIP712("GRIDLOCK ClearingHouse", "1") {
        if (
            address(token).code.length == 0 || source == 0 || account == address(0) || sink == address(0)
                || signer == address(0) || executor == address(0) || admin == address(0)
        ) revert InvalidTerms();
        asset = token;
        sourceChainId = source;
        sourceAccount = account;
        sourceSink = sink;
        relaySigner = signer;
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(EXECUTOR_ROLE, executor);
    }

    modifier whenRunning() {
        if (paused) revert Paused();
        _;
    }

    function setPaused(bool value) external onlyRole(DEFAULT_ADMIN_ROLE) {
        paused = value;
        emit PauseChanged(value);
    }

    /// @notice Associate this contract with its single configured native Hedera token.
    function associateAsset() external onlyRole(EXECUTOR_ROLE) nonReentrant {
        if (block.chainid != 296) revert AssetAssociationFailed();
        IHtsAssetAssociation token = IHtsAssetAssociation(address(asset));
        if (!token.isAssociated()) token.associate();
        if (!token.isAssociated()) revert AssetAssociationFailed();
    }

    function setRelaySigner(address signer) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (signer == address(0) || signer == relaySigner) revert InvalidTerms();
        relaySigner = signer;
        signerEpoch++;
        emit RelaySignerChanged(signer, signerEpoch);
    }

    function obligationHash(ObligationTerms calldata terms) public view returns (bytes32) {
        return _hashTypedDataV4(keccak256(abi.encode(OBLIGATION_TYPEHASH, terms)));
    }

    function batchHash(BatchTerms calldata terms) public view returns (bytes32) {
        return _hashTypedDataV4(keccak256(abi.encode(BATCH_TYPEHASH, terms)));
    }

    function attestationHash(SettlementAttestation calldata attestation) public view returns (bytes32) {
        return _hashTypedDataV4(keccak256(abi.encode(ATTESTATION_TYPEHASH, attestation)));
    }

    function getObligation(bytes32 id) external view returns (ObligationRecord memory) {
        return obligations[id];
    }

    function getReservation(bytes32 id) external view returns (Reservation memory) {
        return reservations[id];
    }

    function registerObligation(ObligationTerms calldata terms, bytes calldata debtorSig, bytes calldata creditorSig)
        external
        whenRunning
        returns (bytes32 id)
    {
        if (
            terms.debtorId == bytes32(0) || terms.creditorId == bytes32(0) || terms.debtorId == terms.creditorId
                || terms.debtor == address(0) || terms.creditor == address(0) || terms.debtor == terms.creditor
                || terms.debtor == address(this) || terms.creditor == address(this) || terms.asset != address(asset)
                || terms.amount == 0 || terms.createdAt > block.timestamp || terms.dueAt < terms.createdAt
                || terms.validUntil < terms.dueAt || terms.validUntil <= block.timestamp
                || terms.validUntil - terms.createdAt > 365 days
        ) revert InvalidTerms();
        if (debtorNonceUsed[terms.debtor][terms.nonce]) revert NonceUsed();
        id = obligationHash(terms);
        _checkSignatures(id, terms.debtor, terms.creditor, debtorSig, creditorSig);
        debtorNonceUsed[terms.debtor][terms.nonce] = true;
        obligations[id] = ObligationRecord(terms, ObligationState.Active, bytes32(0), 0);
        emit ObligationRegistered(id, terms.debtor, terms.creditor);
    }

    function cancelObligation(bytes32 id, uint64 expiresAt, bytes calldata debtorSig, bytes calldata creditorSig)
        external
    {
        ObligationRecord storage record = obligations[id];
        if (!_available(record) || block.timestamp >= expiresAt || block.timestamp >= record.terms.validUntil) {
            revert IneligibleObligation();
        }
        bytes32 digest = _hashTypedDataV4(keccak256(abi.encode(CANCEL_TYPEHASH, id, expiresAt)));
        _checkSignatures(digest, record.terms.debtor, record.terms.creditor, debtorSig, creditorSig);
        record.state = ObligationState.Cancelled;
        record.batchId = bytes32(0);
        record.reservedUntil = 0;
        emit ObligationCancelled(id);
    }

    function reserveBatch(
        BatchTerms calldata terms,
        bytes32[] calldata ids,
        Transfer[] calldata transfers,
        SettlementAttestation calldata attestation,
        bytes calldata signature
    ) external whenRunning onlyRole(EXECUTOR_ROLE) {
        _checkBatch(terms, ids, transfers);
        if (reservations[terms.batchId].state != BatchState.Missing) revert InvalidBatch();
        bytes32 operation = batchHash(terms);
        bytes32 digest = attestationHash(attestation);
        if (
            attestation.operationHash != operation || attestation.sourceChainId != sourceChainId
                || attestation.sourceAccount != sourceAccount || attestation.sourceSink != sourceSink
                || attestation.sourceTxHash == bytes32(0) || attestation.expiresAt < terms.expiresAt
                || ECDSA.recover(digest, signature) != relaySigner
        ) revert InvalidAttestation();
        if (nonceUsed[attestation.nonce]) revert NonceUsed();
        _verifyPositions(terms, ids, transfers, false);
        nonceUsed[attestation.nonce] = true;
        reservations[terms.batchId] =
            Reservation(operation, digest, terms.obligationIdsHash, terms.expiresAt, signerEpoch, BatchState.Reserved);
        for (uint256 i; i < ids.length; ++i) {
            ObligationRecord storage record = obligations[ids[i]];
            record.state = ObligationState.Reserved;
            record.batchId = terms.batchId;
            record.reservedUntil = terms.expiresAt;
        }
        emit BatchReserved(terms.batchId, operation, attestation.nonce, terms.expiresAt);
    }

    function executeBatch(BatchTerms calldata terms, bytes32[] calldata ids, Transfer[] calldata transfers)
        external
        whenRunning
        onlyRole(EXECUTOR_ROLE)
        nonReentrant
    {
        _checkBatch(terms, ids, transfers);
        Reservation storage reservation = reservations[terms.batchId];
        if (
            reservation.state != BatchState.Reserved || reservation.signerEpoch != signerEpoch
                || reservation.operationHash != batchHash(terms)
        ) revert InvalidBatch();
        (Member[6] memory members, uint256 size) = _verifyPositions(terms, ids, transfers, true);
        reservation.state = BatchState.Settled;
        for (uint256 i; i < ids.length; ++i) {
            obligations[ids[i]].state = ObligationState.Settled;
            obligations[ids[i]].reservedUntil = 0;
            emit ObligationDischarged(ids[i], terms.batchId);
        }
        _settle(members, size);
        emit BatchSettled(terms.batchId, reservation.operationHash);
    }

    function releaseExpiredBatch(bytes32 batchId, bytes32[] calldata ids) external {
        Reservation storage reservation = reservations[batchId];
        if (
            reservation.state != BatchState.Reserved || block.timestamp < reservation.expiry
                || ids.length > MAX_OBLIGATIONS || keccak256(abi.encode(ids)) != reservation.obligationIdsHash
        ) revert InvalidBatch();
        reservation.state = BatchState.Released;
        for (uint256 i; i < ids.length; ++i) {
            ObligationRecord storage record = obligations[ids[i]];
            if (record.state == ObligationState.Reserved && record.batchId == batchId) {
                record.state = ObligationState.Active;
                record.batchId = bytes32(0);
                record.reservedUntil = 0;
            }
        }
        emit BatchReleased(batchId);
    }

    function _checkSignatures(
        bytes32 digest,
        address debtor,
        address creditor,
        bytes calldata debtorSig,
        bytes calldata creditorSig
    ) private pure {
        if (ECDSA.recover(digest, debtorSig) != debtor || ECDSA.recover(digest, creditorSig) != creditor) {
            revert InvalidSignature();
        }
    }

    function _checkBatch(BatchTerms calldata terms, bytes32[] calldata ids, Transfer[] calldata transfers)
        private
        view
    {
        if (
            terms.batchId == bytes32(0) || terms.asset != address(asset) || terms.expiresAt <= block.timestamp
                || terms.expiresAt > block.timestamp + 1 hours || ids.length == 0 || ids.length > MAX_OBLIGATIONS
                || transfers.length > MAX_TRANSFERS || terms.obligationIdsHash != keccak256(abi.encode(ids))
                || terms.transfersHash != keccak256(abi.encode(transfers))
        ) revert InvalidBatch();
    }

    function _available(ObligationRecord storage record) private view returns (bool) {
        return record.state == ObligationState.Active
            || (record.state == ObligationState.Reserved && block.timestamp >= record.reservedUntil);
    }

    function _verifyPositions(
        BatchTerms calldata terms,
        bytes32[] calldata ids,
        Transfer[] calldata transfers,
        bool execute
    ) private view returns (Member[6] memory members, uint256 size) {
        uint256[6] memory links;
        for (uint256 i; i < ids.length; ++i) {
            if (i > 0 && ids[i] <= ids[i - 1]) revert InvalidOrdering();
            ObligationRecord storage record = obligations[ids[i]];
            if (!record.terms.nettingConsent || record.terms.validUntil < terms.expiresAt) {
                revert IneligibleObligation();
            }
            if (execute) {
                if (record.state != ObligationState.Reserved || record.batchId != terms.batchId) {
                    revert IneligibleObligation();
                }
            } else if (!_available(record)) {
                if (record.state == ObligationState.Reserved) revert AlreadyReserved();
                revert IneligibleObligation();
            }
            (uint256 debtor, uint256 creditor, uint256 count) = _addTerms(members, size, record.terms);
            size = count;
            links[debtor] |= 1 << creditor;
            links[creditor] |= 1 << debtor;
        }
        uint256 connected = 1;
        for (uint256 pass; pass < size; ++pass) {
            for (uint256 i; i < size; ++i) {
                if (connected & (1 << i) != 0) connected |= links[i];
            }
        }
        if (connected != (1 << size) - 1) revert InvalidBatch();

        for (uint256 i; i < transfers.length; ++i) {
            Transfer calldata transfer = transfers[i];
            if (i > 0) {
                Transfer calldata previous = transfers[i - 1];
                if (
                    transfer.payer < previous.payer
                        || (transfer.payer == previous.payer && transfer.recipient <= previous.recipient)
                ) revert InvalidOrdering();
            }
            uint256 from = _findWallet(members, size, transfer.payer);
            uint256 to = _findWallet(members, size, transfer.recipient);
            if (transfer.amount == 0 || members[from].expected >= 0 || members[to].expected <= 0) {
                revert InvalidTransfer();
            }
            members[from].actual -= int256(uint256(transfer.amount));
            members[to].actual += int256(uint256(transfer.amount));
        }
        for (uint256 i; i < size; ++i) {
            if (members[i].actual != members[i].expected) revert ImbalancedPosition();
        }
    }

    function _addTerms(Member[6] memory members, uint256 size, ObligationTerms storage terms)
        private
        view
        returns (uint256 debtor, uint256 creditor, uint256 count)
    {
        (debtor, size) = _addMember(members, size, terms.debtor, terms.debtorId);
        (creditor, count) = _addMember(members, size, terms.creditor, terms.creditorId);
        members[debtor].expected -= int256(uint256(terms.amount));
        members[creditor].expected += int256(uint256(terms.amount));
    }

    function _addMember(Member[6] memory members, uint256 size, address wallet, bytes32 id)
        private
        pure
        returns (uint256, uint256)
    {
        for (uint256 i; i < size; ++i) {
            if (members[i].wallet == wallet || members[i].id == id) {
                if (members[i].wallet != wallet || members[i].id != id) revert InvalidTerms();
                return (i, size);
            }
        }
        if (size == MAX_MEMBERS) revert InvalidBatch();
        members[size].wallet = wallet;
        members[size].id = id;
        return (size, size + 1);
    }

    function _findWallet(Member[6] memory members, uint256 size, address wallet) private pure returns (uint256) {
        for (uint256 i; i < size; ++i) {
            if (members[i].wallet == wallet) return i;
        }
        revert InvalidTransfer();
    }

    function _settle(Member[6] memory members, uint256 size) private {
        uint256 opening = asset.balanceOf(address(this));
        for (uint256 i; i < size; ++i) {
            members[i].openingBalance = asset.balanceOf(members[i].wallet);
        }
        for (uint256 i; i < size; ++i) {
            Member memory member = members[i];
            if (member.expected < 0) {
                uint256 debit = uint256(-member.expected);
                if (member.openingBalance < debit || asset.allowance(member.wallet, address(this)) < debit) {
                    revert InsufficientFunds(member.wallet);
                }
                asset.safeTransferFrom(member.wallet, address(this), debit);
            }
        }
        for (uint256 i; i < size; ++i) {
            Member memory member = members[i];
            if (member.expected > 0) asset.safeTransfer(member.wallet, uint256(member.expected));
        }
        for (uint256 i; i < size; ++i) {
            Member memory member = members[i];
            uint256 expectedBalance = member.expected < 0
                ? member.openingBalance - uint256(-member.expected)
                : member.openingBalance + uint256(member.expected);
            if (asset.balanceOf(member.wallet) != expectedBalance) revert TokenDeltaMismatch(member.wallet);
        }
        if (asset.balanceOf(address(this)) != opening) revert TokenDeltaMismatch(address(this));
    }
}
