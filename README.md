# Nad.fun Bonding Curve Sniper

> ⚠️ **WARNING**: Use at your own risk. This code has not been tested on mainnet. Always test thoroughly and start with small amounts.

Automatically buys tokens when new bonding curves are created on Nad.fun.

## Features

- Real-time monitoring via WebSocket
- Automatic token purchases on curve creation
- Configurable buy amount and slippage
- Gas management and duplicate prevention

## Quick Start

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Configure environment:**
   ```bash
   cp .env.example .env
   # Edit .env with your values
   ```

3. **Required variables:**
   - `WS_RPC_URL` - WebSocket RPC URL
   - `HTTP_RPC_URL` - HTTP RPC URL
   - `PRIVATE_KEY` - Wallet private key

4. **Optional variables:**
   - `BUY_AMOUNT_MON` - Amount per buy (default: 0.1)
   - `SLIPPAGE_PERCENT` - Slippage tolerance (default: 5.0)
   - `MAX_GAS_PRICE` - Max gas price in gwei

5. **Run:**
   ```bash
   ts-node nadfun-sniper.ts
   # or
   bun run nadfun-sniper.ts
   ```

## How It Works

1. Connects to WebSocket and listens for `CurveCreate` events
2. Gets quote and calculates minimum tokens with slippage
3. Estimates gas with 20% buffer
4. Executes buy transaction
5. Tracks successful/failed buys

## Safety Features

- Duplicate prevention (won't buy same token twice)
- Concurrent buy protection (mutex)
- Balance verification before starting
- Comprehensive error handling

## Troubleshooting

- **Insufficient balance**: Ensure wallet has enough MON
- **Gas estimation failed**: Sniper continues with network defaults
- **No events**: Verify `WS_RPC_URL` and WebSocket connection
- **Buy failures**: Check slippage tolerance and gas prices

## Notes

- Ensure sufficient MON balance before starting
- Monitor gas prices if using `MAX_GAS_PRICE`
- Press Ctrl+C to stop gracefully
- The sniper runs indefinitely until stopped
