const elements = Object.fromEntries(
  ['connect-button', 'refresh-button', 'balance', 'asset-balance', 'balance-description',
    'scan-status', 'connection-status', 'wallet-address', 'wallet-network',
    'message', 'today', 'history-list', 'history-note', 'networth', 'public-address-button'].map((id) => [id, document.getElementById(id)])
);

const publicAddress = 'C7tPtspJAXvQENZyPUv6TDapPyEysMGRzNrRUHKqoQyW';
const rpcEndpoints = [
  'https://api.mainnet-beta.solana.com',
  'https://api.mainnet.solana.com',
  'https://solana-rpc.publicnode.com',
  'https://rpc.ankr.com/solana'
];
const priceEndpoints = [
  'https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd',
  'https://api.coinbase.com/v2/prices/SOL-USD/spot'
];
let provider = null;
let account = null;
let balance = null;
let generation = 0;
let refreshId = 0;
let listeningProvider = null;
let history = [];
let historyStorageError = false;
const historyLimit = 100;
let solUsdPrice = null;
let publicCheckInProgress = false;
let publicAddressChecked = false;

elements.today.textContent = new Intl.DateTimeFormat(undefined, {
  month: 'long', day: 'numeric', year: 'numeric'
}).format(new Date());

function message(text, isError = false) {
  elements.message.textContent = text;
  elements.message.classList.toggle('error', isError);
}

function formatSol(lamports) {
  const whole = lamports / 1000000000n;
  const fraction = (lamports % 1000000000n).toString().padStart(9, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

function renderHistory() {
  elements['history-list'].replaceChildren();
  if (!account) {
    elements['history-note'].textContent = 'Connect a wallet to see its locally stored history.';
    return;
  }
  elements['history-note'].textContent = historyStorageError
    ? 'Browser storage is unavailable or invalid. New history is only available until you disconnect or reload.'
    : history.length ? 'Up to 100 readings are stored in this browser for this wallet.' : 'No readings yet. History begins with the next successful balance update.';
  for (const entry of [...history].reverse()) {
    const row = document.createElement('div');
    const time = document.createElement('time');
    const amount = document.createElement('strong');
    row.className = 'history-row';
    time.dateTime = new Date(entry.time).toISOString();
    time.textContent = new Date(entry.time).toLocaleString();
    amount.textContent = `${formatSol(BigInt(entry.lamports))} SOL`;
    row.append(time, amount);
    elements['history-list'].append(row);
  }
}

function loadHistory() {
  history = [];
  historyStorageError = false;
  if (account) {
    try {
      const saved = localStorage.getItem(`walletpulse:solana:history:${account}`);
      if (saved !== null) {
        const parsed = JSON.parse(saved);
        if (!Array.isArray(parsed) || !parsed.every((entry) =>
          entry && Number.isSafeInteger(entry.time) && entry.time >= 0 &&
          entry.time <= 8640000000000000 && typeof entry.lamports === 'string' &&
          /^(0|[1-9]\d{0,15})$/.test(entry.lamports) &&
          BigInt(entry.lamports) <= BigInt(Number.MAX_SAFE_INTEGER)
        )) throw new Error('Invalid balance history.');
        history = parsed.slice(-historyLimit);
      }
    } catch (error) {
      historyStorageError = true;
    }
  }
  renderHistory();
}

function recordBalance() {
  const last = history.at(-1);
  if (last && last.lamports === balance.toString()) return;
  history.push({ time: Date.now(), lamports: balance.toString() });
  history = history.slice(-historyLimit);
  if (!historyStorageError) {
    try {
      localStorage.setItem(`walletpulse:solana:history:${account}`, JSON.stringify(history));
    } catch (error) {
      historyStorageError = true;
    }
  }
  renderHistory();
}

async function refreshSolPrice() {
  for (const endpoint of priceEndpoints) {
    try {
      const response = await fetch(endpoint);
      if (!response.ok) continue;
      const data = await response.json();
      const price = endpoint.includes('coingecko')
        ? data.solana && data.solana.usd
        : data.data && data.data.amount;
      if (Number.isFinite(Number(price)) && Number(price) > 0) {
        solUsdPrice = Number(price);
        updateView();
        return;
      }
    } catch (error) {
      // Try the next public price endpoint.
    }
  }
}

async function fetchBalanceForAddress(address) {
  for (const endpoint of rpcEndpoints) {
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getBalance', params: [address, { commitment: 'confirmed' }] })
      });
      if (!response.ok) continue;
      const data = await response.json();
      if (data.error) continue;
      const result = data.result && data.result.value;
      if (Number.isSafeInteger(result) && result >= 0) return result;
    } catch (error) {
      // Try the next public RPC endpoint.
    }
  }
  throw new Error('All Solana balance endpoints are unavailable.');
}

function updateView() {
  elements['connect-button'].textContent = account ? `${account.slice(0, 4)}...${account.slice(-4)}` : 'Connect wallet ↗';
  elements['connection-status'].textContent = account ? 'Connected' : publicAddressChecked ? 'Public address' : 'Not connected';
  elements['wallet-address'].textContent = account
    ? `${account.slice(0, 4)}...${account.slice(-4)}`
    : publicAddressChecked ? `${publicAddress.slice(0, 4)}...${publicAddress.slice(-4)}` : '—';
  elements['wallet-address'].title = account || (publicAddressChecked ? publicAddress : '');
  elements['wallet-network'].textContent = account ? 'Solana mainnet RPC' : publicAddressChecked ? 'Solana mainnet' : '—';
  elements['refresh-button'].disabled = !account;
  elements.balance.textContent = balance === null ? '—' : formatSol(balance);
  elements['asset-balance'].textContent = balance === null ? '—' : `${formatSol(balance)} SOL`;
  elements.networth.textContent = balance === null || solUsdPrice === null
    ? '—'
    : `$${(Number(balance) / 1e9 * solUsdPrice).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  elements['balance-description'].textContent = !account ? 'Connect your Solflare wallet to see your balance.' : balance === null ? 'Waiting for a balance update.' : 'Native SOL balance on Solana mainnet.';
  if (!account) elements['scan-status'].textContent = 'Waiting for wallet';
}

async function refreshBalance() {
  if (!account) return;
  const currentGeneration = generation;
  const currentRefresh = ++refreshId;
  const currentAccount = account;
  elements['scan-status'].textContent = 'Checking balance...';
  try {
    const result = await fetchBalanceForAddress(currentAccount);
    if (currentGeneration !== generation || currentRefresh !== refreshId) return;
    if (!Number.isSafeInteger(result) || result < 0) throw new Error('Balance is outside the supported range.');
    balance = BigInt(result);
    recordBalance();
    updateView();
    elements['scan-status'].textContent = `Updated ${new Date().toLocaleTimeString()} · refreshes every 20 sec`;
  } catch (error) {
    if (currentGeneration !== generation || currentRefresh !== refreshId) return;
    balance = null;
    updateView();
    elements['scan-status'].textContent = 'Balance update failed';
    message(`Could not update balance: ${error.message || 'Check your connection.'}`, true);
  }
}

function syncWallet(publicKey) {
  generation++;
  publicAddressChecked = false;
  account = publicKey ? publicKey.toString() : null;
  balance = null;
  loadHistory();
  updateView();
  if (account) refreshBalance();
}

elements['connect-button'].addEventListener('click', async () => {
  provider = window.solflare;
  if (!provider || !provider.isSolflare) {
    message('Solflare was not found. Install the Solflare browser extension, then reload this page.', true);
    return;
  }
  if (listeningProvider !== provider) {
    provider.on('accountChanged', (publicKey) => { message(''); syncWallet(publicKey); });
    provider.on('disconnect', () => {
      syncWallet(null);
      message('Wallet disconnected. Reconnect to resume monitoring.', true);
    });
    listeningProvider = provider;
  }
  try {
    message('');
    const response = await provider.connect();
    syncWallet(response.publicKey || provider.publicKey);
  } catch (error) {
    message(`Could not connect wallet: ${error.message || 'Please try again.'}`, true);
  }
});

elements['refresh-button'].addEventListener('click', () => {
  message('');
  refreshBalance();
});

elements['public-address-button'].addEventListener('click', async () => {
  if (publicCheckInProgress) return;
  publicCheckInProgress = true;
  publicAddressChecked = true;
  elements['public-address-button'].disabled = true;
  elements['scan-status'].textContent = 'Checking specified address...';
  elements['wallet-address'].textContent = `${publicAddress.slice(0, 4)}...${publicAddress.slice(-4)}`;
  elements['wallet-address'].title = publicAddress;
  elements['connection-status'].textContent = 'Public address';
  elements['wallet-network'].textContent = 'Solana mainnet';
  try {
    await refreshSolPrice();
    const result = await fetchBalanceForAddress(publicAddress);
    balance = BigInt(result);
    updateView();
    elements['scan-status'].textContent = `Address updated ${new Date().toLocaleTimeString()}`;
    elements['balance-description'].textContent = solUsdPrice === null
      ? 'Native SOL balance on Solana mainnet. USD price unavailable.'
      : 'Native SOL balance on Solana mainnet.';
    message('');
  } catch (error) {
    elements['scan-status'].textContent = 'Address check failed';
    message(`Could not read the public address: ${error.message || 'Check network access.'}`, true);
  } finally {
    publicCheckInProgress = false;
    elements['public-address-button'].disabled = false;
  }
});

refreshSolPrice();
setInterval(refreshBalance, 20000);
setInterval(refreshSolPrice, 60000);
updateView();
