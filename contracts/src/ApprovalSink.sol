// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @notice Sepolia endpoint for a governed account's exact operation approvals.
contract ApprovalSink {
    error UnauthorizedAccount();
    error InvalidBinding();
    error InvalidScope();
    error InvalidTarget();
    error NonceUsed();
    error Expired();

    event DestinationBound(address indexed clearingHouse);
    event OperationApproved(
        uint8 indexed scope,
        bytes32 indexed operationHash,
        uint256 destinationChainId,
        address indexed target,
        uint64 nonce,
        uint64 expiresAt
    );

    address public immutable governedAccount;
    address public immutable deployer;
    uint256 public immutable destinationChainId;
    address public immutable router;
    address public clearingHouse;
    mapping(uint8 scope => mapping(uint64 nonce => bool used)) public nonceUsed;

    constructor(address account, uint256 destination, address swapRouter) {
        if (account == address(0) || destination == 0) revert InvalidBinding();
        governedAccount = account;
        deployer = msg.sender;
        destinationChainId = destination;
        router = swapRouter;
    }

    function bindDestination(address target) external {
        if (msg.sender != deployer) revert UnauthorizedAccount();
        if (target == address(0) || clearingHouse != address(0)) revert InvalidBinding();
        clearingHouse = target;
        emit DestinationBound(target);
    }

    function approve(
        uint8 scope,
        bytes32 operationHash,
        uint256 destination,
        address target,
        uint64 nonce,
        uint64 expiresAt
    ) external {
        if (msg.sender != governedAccount) revert UnauthorizedAccount();
        if (scope != 1 && scope != 2) revert InvalidScope();
        if (
            clearingHouse == address(0) || destination != destinationChainId || target == address(0)
                || target != (scope == 1 ? clearingHouse : router) || operationHash == bytes32(0)
        ) revert InvalidTarget();
        if (expiresAt <= block.timestamp) revert Expired();
        if (nonceUsed[scope][nonce]) revert NonceUsed();
        nonceUsed[scope][nonce] = true;
        emit OperationApproved(scope, operationHash, destination, target, nonce, expiresAt);
    }
}
