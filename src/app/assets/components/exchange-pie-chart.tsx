import { Pie } from 'react-chartjs-2';
import { Chart, ArcElement, Tooltip, Legend } from 'chart.js';
Chart.register(ArcElement, Tooltip, Legend);

export type ExchangeBalances = Record<string, Record<string, { usdValue: number; priceUnavailable: boolean }>>;

export default function ExchangePieChart({ exchangeBalances, loading }: { exchangeBalances: ExchangeBalances; loading: boolean }) {
  if (loading) return <div className="flex items-center justify-center py-8 text-gray-500">Loading balances...</div>;
  if (!Object.values(exchangeBalances).some(group => Object.keys(group).length)) {
    return <p className="py-8 text-center text-sm text-muted-foreground">No positions to show.</p>;
  }

  return (
    <div className="flex flex-wrap gap-8 justify-center">
      {Object.entries(exchangeBalances).filter(([, group]) => Object.keys(group).length).map(([exchange, assetBalances]) => {
        // Calculate total USD value
        const totalUsdValue = Object.values(assetBalances).reduce((sum, asset) => sum + asset.usdValue, 0);
        
        // Sort assets by USD value (descending)
        const sortedAssets = Object.entries(assetBalances).sort((a, b) => b[1].usdValue - a[1].usdValue);
        const hasUnavailablePrice = sortedAssets.some(([, data]) => data.priceUnavailable);
        
        const labels = sortedAssets.map(([asset, data]) => {
          if (data.priceUnavailable) return `${asset}: price unavailable`;
          const percent = totalUsdValue > 0 ? ((data.usdValue / totalUsdValue) * 100).toFixed(2) : '0.00';
          const usdFormatted = data.usdValue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
          return `${asset}: $${usdFormatted} (${percent}%)`;
        });
        
        const dataValues = sortedAssets.map(([, data]) => data.usdValue);
        
        const data = {
          labels,
          datasets: [
            {
              data: dataValues,
              backgroundColor: [
                '#60a5fa', '#fbbf24', '#34d399', '#f87171', '#a78bfa', 
                '#f472b6', '#38bdf8', '#facc15', '#4ade80', '#fb7185',
              ],
              borderWidth: 2,
              borderColor: '#ffffff',
            },
          ],
        };
        
        return (
          <div key={exchange} className="flex flex-col items-center">
            <h3 className="font-semibold mb-2 text-lg">
              {exchange.charAt(0).toUpperCase() + exchange.slice(1)}
            </h3>
            <p className="text-sm text-gray-600 dark:text-gray-400 mb-3">
              Estimated total: {hasUnavailablePrice ? '~' : ''}${totalUsdValue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              {hasUnavailablePrice && (
                <span className="ml-1 text-xs text-amber-600 dark:text-amber-400">(some prices unavailable)</span>
              )}
            </p>
            <div style={{ width: 280, height: 280 }}>
              {totalUsdValue === 0 ? <p className="p-6 text-center text-sm text-gray-600 dark:text-gray-400">Prices unavailable for this allocation.</p> : <Pie
                data={data}
                options={{
                  plugins: {
                    legend: {
                      position: 'bottom',
                      labels: {
                        boxWidth: 12,
                        padding: 10,
                        font: {
                          size: 11
                        }
                      }
                    },
                    tooltip: {
                      callbacks: {
                        label: function(context) {
                          const label = context.label || '';
                          return label;
                        }
                      }
                    }
                  }
                }}
              />}
            </div>
          </div>
        );
      })}
    </div>
  );
} 
