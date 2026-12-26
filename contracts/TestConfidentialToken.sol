// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, euint64, ebool} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

contract TestConfidentialToken is ZamaMultiChainConfig {
    string public name;
    string public symbol;
    string public contractURI;

    mapping(address => euint64) private _balances;
    mapping(address => mapping(address => uint48)) private _operators;

    event ConfidentialTransfer(address indexed from, address indexed to, euint64 indexed amount);
    event OperatorSet(address indexed holder, address indexed operator, uint48 until);

    error InvalidReceiver(address receiver);
    error UnauthorizedSpender(address holder, address spender);

    constructor(string memory name_, string memory symbol_, string memory uri_) {
        name = name_;
        symbol = symbol_;
        contractURI = uri_;
    }

    function decimals() public pure returns (uint8) {
        return 6;
    }

    function confidentialBalanceOf(address account) external view returns (euint64) {
        return _balances[account];
    }

    function setOperator(address operator, uint48 until) external {
        _operators[msg.sender][operator] = until;
        emit OperatorSet(msg.sender, operator, until);
    }

    function isOperator(address holder, address spender) public view returns (bool) {
        return holder == spender || block.timestamp <= _operators[holder][spender];
    }

    function faucetMint(address to, uint64 amount) external {
        if (to == address(0)) revert InvalidReceiver(to);
        euint64 minted = FHE.asEuint64(amount);
        euint64 currentBal = FHE.isInitialized(_balances[to]) ? _balances[to] : FHE.asEuint64(0);
        euint64 newBal = FHE.add(currentBal, minted);
        _balances[to] = newBal;
        FHE.allowThis(newBal);
        FHE.allow(newBal, to);
        emit ConfidentialTransfer(address(0), to, minted);
    }

    function confidentialTransfer(address to, euint64 amount) external returns (euint64 transferred) {
        return _transfer(msg.sender, to, amount);
    }

    function confidentialTransferFrom(
        address from,
        address to,
        euint64 amount
    ) external returns (euint64 transferred) {
        if (!isOperator(from, msg.sender)) revert UnauthorizedSpender(from, msg.sender);
        return _transfer(from, to, amount);
    }

    function _transfer(address from, address to, euint64 amount) internal returns (euint64 transferred) {
        if (to == address(0)) revert InvalidReceiver(to);

        euint64 fromBal = FHE.isInitialized(_balances[from]) ? _balances[from] : FHE.asEuint64(0);
        ebool hasEnough = FHE.le(amount, fromBal);
        transferred = FHE.select(hasEnough, amount, FHE.asEuint64(0));

        if (from != to) {
            euint64 newFromBal = FHE.sub(fromBal, transferred);
            euint64 toBal = FHE.isInitialized(_balances[to]) ? _balances[to] : FHE.asEuint64(0);
            euint64 newToBal = FHE.add(toBal, transferred);

            _balances[from] = newFromBal;
            _balances[to] = newToBal;

            FHE.allowThis(newFromBal);
            FHE.allow(newFromBal, from);
            FHE.allowThis(newToBal);
            FHE.allow(newToBal, to);
        }

        FHE.allowThis(transferred);
        FHE.allow(transferred, from);
        FHE.allow(transferred, to);
        FHE.allowTransient(transferred, msg.sender);

        emit ConfidentialTransfer(from, to, transferred);
    }
}
