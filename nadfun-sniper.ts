/**
 * Nad.fun Bonding Curve Sniper
 * 
 * Automatically buys tokens when new bonding curves are created
 * 
 * Usage:
 * bun run nadfun-curve-sniper.ts
 * 
 * Environment variables:
 * - WS_RPC_URL: WebSocket RPC URL for streaming (required)
 * - HTTP_RPC_URL: HTTP RPC URL for transactions (required)
 * - PRIVATE_KEY: Private key for wallet (required)
 * - BUY_AMOUNT_MON: Amount of MON to spend per buy (default: 0.1)
 * - SLIPPAGE_PERCENT: Slippage tolerance (default: 5.0)
 * - MAX_GAS_PRICE: Maximum gas price in gwei (optional)
 */

import { 
  CurveStream, 
  CurveEventType, 
  Trade,
  calculateSlippage,
  formatUnits, 
  parseUnits 
} from '@nadfun/sdk'
import { config } from 'dotenv'

config()

interface SniperConfig {
  wsRpcUrl: string
  httpRpcUrl: string
  privateKey: string
  buyAmountMon: bigint
  slippagePercent: number
  maxGasPrice?: bigint
}

interface SniperStats {
  totalSnipes: number
  successfulBuys: number
  failedBuys: number
}

class NadFunSniper {
  private config: SniperConfig
  private trade: Trade
  private curveStream: CurveStream | null = null
  private snipedTokens: Set<string> = new Set()
  private stats: SniperStats = {
    totalSnipes: 0,
    successfulBuys: 0,
    failedBuys: 0,
  }
  private isBuying: boolean = false
  private statsInterval: NodeJS.Timeout | null = null
  private onEventUnsubscribe: (() => void) | null = null

  constructor(config: SniperConfig) {
    this.config = config
    this.trade = new Trade(config.httpRpcUrl, config.privateKey)
  }

  /**
   * Validates configuration and checks wallet balance
   */
  private async validateAndCheckBalance(): Promise<void> {
    console.log('📋 Configuration:')
    console.log(`   Wallet: ${this.trade.account.address}`)
    console.log(`   Buy Amount: ${formatUnits(this.config.buyAmountMon, 18)} MON`)
    console.log(`   Slippage: ${this.config.slippagePercent}%`)
    if (this.config.maxGasPrice) {
      console.log(`   Max Gas Price: ${this.config.maxGasPrice} gwei`)
    }
    console.log('')

    // Check balance
    try {
      const monBalance = await this.trade.publicClient.getBalance({
        address: this.trade.account.address as `0x${string}`,
      })
      console.log(`💰 Balance: ${formatUnits(monBalance, 18)} MON`)

      if (monBalance < this.config.buyAmountMon) {
        throw new Error(
          `Insufficient balance. Need ${formatUnits(this.config.buyAmountMon, 18)} MON`
        )
      }
    } catch (error: any) {
      if (error.message) {
        throw error
      }
      throw new Error(`Error checking balance: ${error}`)
    }
  }

  /**
   * Handles new curve creation events
   */
  private handleCurveCreateEvent(createEvent: any): void {
    const tokenAddress = createEvent.token.toLowerCase()

    // Skip if already sniped
    if (this.snipedTokens.has(tokenAddress)) {
      console.log(`⏭️  Token ${tokenAddress} already sniped, skipping`)
      return
    }

    // Prevent concurrent buys
    if (this.isBuying) {
      console.log(`⏳ Buy in progress, skipping ${tokenAddress}`)
      return
    }

    this.stats.totalSnipes++
    this.snipedTokens.add(tokenAddress)

    console.log('\n🎉 NEW TOKEN CREATED!')
    console.log(`   Token: ${tokenAddress}`)
    console.log(`   Name: ${createEvent.name || 'N/A'}`)
    console.log(`   Symbol: ${createEvent.symbol || 'N/A'}`)
    console.log(`   Creator: ${createEvent.creator}`)
    console.log(`   Pool: ${createEvent.pool}`)
    console.log(`   Block: ${createEvent.blockNumber}`)
    console.log(`   TX: ${createEvent.transactionHash}`)
    console.log('')

    // Execute buy asynchronously
    this.executeBuy(tokenAddress as `0x${string}`, createEvent).catch((error) => {
      console.error(`❌ Error executing buy for ${tokenAddress}:`, error)
    })
  }

  /**
   * Executes a buy transaction for a token
   */
  private async executeBuy(
    tokenAddress: `0x${string}`,
    createEvent: any
  ): Promise<void> {
    if (this.isBuying) {
      return
    }

    this.isBuying = true

    try {
      console.log(`🛒 Executing buy for ${tokenAddress}...`)

      // Get quote
      const quote = await this.trade.getAmountOut(
        tokenAddress,
        this.config.buyAmountMon,
        true
      )
      const minTokens = calculateSlippage(quote.amount, this.config.slippagePercent)

      console.log(`📈 Quote: ${formatUnits(quote.amount, 18)} tokens`)
      console.log(
        `   Min (${this.config.slippagePercent}% slippage): ${formatUnits(minTokens, 18)} tokens`
      )

      // Determine router type
      const routerType = quote.router.toLowerCase().includes('4fbdc') ? 'bonding' : 'dex'
      console.log(`🔄 Router: ${routerType}`)

      // Estimate gas
      const { gasLimit, gasPrice } = await this.estimateGas(
        quote.router,
        tokenAddress,
        minTokens
      )

      // Execute buy
      const buyParams = {
        token: tokenAddress,
        to: this.trade.account.address as `0x${string}`,
        amountIn: this.config.buyAmountMon,
        amountOutMin: minTokens,
        deadline: Math.floor(Date.now() / 1000) + 300, // 5 minutes
        gasLimit,
        gasPrice,
      }

      console.log('🚀 Sending buy transaction...')
      const txHash = await this.trade.buy(buyParams, quote.router as `0x${string}`)

      this.stats.successfulBuys++
      console.log('✅ Buy successful!')
      console.log(`   TX Hash: ${txHash}`)
      console.log(`   🔗 Explorer: https://monadvision.com/tx/${txHash}`)
      console.log(
        `   📊 Stats: ${this.stats.successfulBuys} successful / ${this.stats.failedBuys} failed\n`
      )
    } catch (error: any) {
      this.stats.failedBuys++
      console.error(`❌ Buy failed for ${tokenAddress}:`, error.message || error)
      console.log(
        `   📊 Stats: ${this.stats.successfulBuys} successful / ${this.stats.failedBuys} failed\n`
      )
    } finally {
      this.isBuying = false
    }
  }

  /**
   * Estimates gas for the buy transaction
   */
  private async estimateGas(
    router: string,
    tokenAddress: `0x${string}`,
    minTokens: bigint
  ): Promise<{ gasLimit?: bigint; gasPrice?: bigint }> {
    let gasLimit: bigint | undefined
    let gasPrice: bigint | undefined

    try {
      const estimatedGas = await this.trade.estimateGas(router as `0x${string}`, {
        type: 'Buy',
        token: tokenAddress,
        amountIn: this.config.buyAmountMon,
        amountOutMin: minTokens,
        to: this.trade.account.address as `0x${string}`,
        deadline: BigInt(Math.floor(Date.now() / 1000) + 300),
      })

      // Add 20% buffer
      gasLimit = (estimatedGas * 120n) / 100n
      console.log(`⛽ Gas: ${gasLimit.toString()} (estimated: ${estimatedGas.toString()})`)

      // Get current gas price if max is set
      if (this.config.maxGasPrice) {
        const feeData = await this.trade.publicClient.estimateFeesPerGas()
        if (feeData.gasPrice) {
          const currentGasPrice = feeData.gasPrice
          gasPrice =
            currentGasPrice > this.config.maxGasPrice
              ? this.config.maxGasPrice
              : currentGasPrice
          console.log(`⛽ Gas Price: ${formatUnits(gasPrice, 9)} gwei`)
        }
      }
    } catch (gasError) {
      console.warn(`⚠️  Gas estimation failed, using defaults: ${gasError}`)
      // Continue without gas limit/price - let network estimate
    }

    return { gasLimit, gasPrice }
  }

  /**
   * Sets up the curve stream and event handlers
   */
  private setupCurveStream(): void {
    console.log('📡 Creating CurveStream for Create events...')
    this.curveStream = new CurveStream(this.config.wsRpcUrl)
    this.curveStream.subscribeEvents([CurveEventType.Create])

    // Handle new token creation events
    this.onEventUnsubscribe = this.curveStream.onEvent(async (event) => {
      if (event.type !== CurveEventType.Create) {
        return
      }

      this.handleCurveCreateEvent(event as any)
    })
  }

  /**
   * Sets up periodic stats display and graceful shutdown
   */
  private setupStatsAndShutdown(): void {
    // Show stats every 30 seconds
    this.statsInterval = setInterval(() => {
      if (this.stats.totalSnipes > 0) {
        console.log(
          `📊 Stats: ${this.stats.totalSnipes} tokens detected | ${this.stats.successfulBuys} successful buys | ${this.stats.failedBuys} failed buys`
        )
      } else {
        console.log('⏳ Waiting for new token creations...')
      }
    }, 30000)

    // Graceful shutdown
    process.on('SIGINT', () => {
      this.stop()
    })
  }

  /**
   * Starts the sniper
   */
  async start(): Promise<void> {
    console.log('🎯 Nad.fun Bonding Curve Sniper\n')

    // Validate configuration and check balance
    await this.validateAndCheckBalance()

    // Setup curve stream
    this.setupCurveStream()

    console.log('🔴 Listening for CurveCreate events...')
    console.log('💡 New token creations will trigger automatic buys')
    console.log('⏳ Press Ctrl+C to stop\n')

    // Start the stream
    if (!this.curveStream) {
      throw new Error('CurveStream not initialized')
    }
    await this.curveStream.start()

    // Setup stats and shutdown handlers
    this.setupStatsAndShutdown()

    // Keep running indefinitely
    await this.keepRunning()
  }

  /**
   * Stops the sniper gracefully
   */
  stop(): void {
    console.log('\n🛑 Stopping sniper...')

    if (this.statsInterval) {
      clearInterval(this.statsInterval)
    }

    if (this.onEventUnsubscribe) {
      this.onEventUnsubscribe()
    }

    if (this.curveStream) {
      this.curveStream.stop()
    }

    console.log(`📊 Final stats:`)
    console.log(`   Tokens detected: ${this.stats.totalSnipes}`)
    console.log(`   Successful buys: ${this.stats.successfulBuys}`)
    console.log(`   Failed buys: ${this.stats.failedBuys}`)
    process.exit(0)
  }

  /**
   * Keeps the process running indefinitely
   */
  private async keepRunning(): Promise<void> {
    await new Promise(() => {})
  }

  /**
   * Gets current statistics
   */
  getStats(): SniperStats {
    return { ...this.stats }
  }
}

/**
 * Loads configuration from environment variables
 */
function loadConfig(): SniperConfig {
  const wsRpcUrl = process.env.WS_RPC_URL
  const httpRpcUrl = process.env.HTTP_RPC_URL || process.env.RPC_URL
  const privateKey = process.env.PRIVATE_KEY
  const buyAmountMon = parseUnits(process.env.BUY_AMOUNT_MON || '0.1', 18)
  const slippagePercent = Number(process.env.SLIPPAGE_PERCENT || '5.0')
  const maxGasPrice = process.env.MAX_GAS_PRICE ? BigInt(process.env.MAX_GAS_PRICE) : undefined

  if (!wsRpcUrl) {
    console.error('❌ WS_RPC_URL is required')
    console.log('💡 Set WS_RPC_URL environment variable')
    process.exit(1)
  }

  if (!httpRpcUrl) {
    console.error('❌ HTTP_RPC_URL is required')
    console.log('💡 Set HTTP_RPC_URL or RPC_URL environment variable')
    process.exit(1)
  }

  if (!privateKey) {
    console.error('❌ PRIVATE_KEY is required')
    console.log('💡 Set PRIVATE_KEY environment variable')
    process.exit(1)
  }

  return {
    wsRpcUrl,
    httpRpcUrl,
    privateKey,
    buyAmountMon,
    slippagePercent,
    maxGasPrice,
  }
}

/**
 * Main entry point
 */
async function main() {
  try {
    const config = loadConfig()
    const sniper = new NadFunSniper(config)
    await sniper.start()
  } catch (error) {
    console.error('❌ Fatal error:', error)
    process.exit(1)
  }
}

// Run the sniper if this file is executed directly
main()
