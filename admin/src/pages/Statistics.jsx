import { useState, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import api from '../utils/api';
import {
  FiEye,
  FiShoppingCart,
  FiDollarSign,
  FiTrendingUp,
  FiBarChart2,
  FiRefreshCw,
} from 'react-icons/fi';
import {
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
  ComposedChart,
} from 'recharts';

// ==================== CẤU HÌNH ====================

const GRANULARITIES = [
  { key: 'day', label: 'Ngày' },
  { key: 'week', label: 'Tuần' },
  { key: 'month', label: 'Tháng' },
  { key: 'year', label: 'Năm' },
];

// Khoảng thời gian mặc định (số ngày) cho từng mức gộp.
const DEFAULT_RANGE_DAYS = {
  day: 30,
  week: 84,
  month: 365,
  year: 365 * 5,
};

const money = (v) => (Number(v) || 0).toLocaleString('vi-VN');
const moneyShort = (v) => {
  const n = Number(v) || 0;
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}k`;
  return `${n}`;
};

const TOOLTIP_STYLE = {
  backgroundColor: '#1e293b',
  border: '1px solid #334155',
  borderRadius: '8px',
  color: '#e2e8f0',
};

const AXIS_PROPS = {
  stroke: '#94a3b8',
  fontSize: 11,
  tickLine: false,
};

// ==================== TRANG ====================

export default function Statistics() {
  const [granularity, setGranularity] = useState('day');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ['admin-analytics', granularity, from, to],
    queryFn: async () => {
      const params = { granularity };
      if (from) params.from = from;
      if (to) params.to = to;
      const { data: res } = await api.get('/admin/analytics', { params });
      return res;
    },
  });

  const series = data?.series || [];
  const totals = data?.totals || {
    visits: 0,
    ordersCount: 0,
    revenue: 0,
    depositsCount: 0,
    depositsAmount: 0,
    accountsSold: 0,
  };

  // Dữ liệu cho biểu đồ ghép (đơn + doanh thu).
  const ordersChartData = useMemo(
    () =>
      series.map((s) => ({
        label: s.label,
        donHang: s.ordersCount,
        doanhThu: s.revenue,
      })),
    [series]
  );

  // Dữ liệu cho biểu đồ nạp tiền.
  const depositsChartData = useMemo(
    () =>
      series.map((s) => ({
        label: s.label,
        soLan: s.depositsCount,
        tongTien: s.depositsAmount,
      })),
    [series]
  );

  const statCards = [
    {
      title: 'Lượt truy cập',
      value: money(totals.visits),
      icon: FiEye,
      textColor: 'text-cyan-400',
      bgColor: 'bg-cyan-500/10',
      borderColor: 'border-cyan-500/30',
    },
    {
      title: 'Đơn hàng',
      value: money(totals.ordersCount),
      icon: FiShoppingCart,
      textColor: 'text-blue-400',
      bgColor: 'bg-blue-500/10',
      borderColor: 'border-blue-500/30',
    },
    {
      title: 'Doanh thu',
      value: `${money(totals.revenue)}đ`,
      icon: FiDollarSign,
      textColor: 'text-green-400',
      bgColor: 'bg-green-500/10',
      borderColor: 'border-green-500/30',
    },
    {
      title: 'Lượt nạp tiền',
      value: money(totals.depositsCount),
      sub: `${money(totals.depositsAmount)}đ`,
      icon: FiTrendingUp,
      textColor: 'text-amber-400',
      bgColor: 'bg-amber-500/10',
      borderColor: 'border-amber-500/30',
    },
    {
      title: 'Tài khoản đã bán',
      value: money(totals.accountsSold),
      icon: FiBarChart2,
      textColor: 'text-purple-400',
      bgColor: 'bg-purple-500/10',
      borderColor: 'border-purple-500/30',
    },
  ];

  const rangeHint = data?.from && data?.to ? `${data.from} → ${data.to}` : '';

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-100">Thống kê</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Lượt truy cập, đơn hàng, nạp tiền và số tài khoản đã bán
            {rangeHint ? ` (${rangeHint})` : ''}
          </p>
        </div>
        <button
          onClick={() => refetch()}
          disabled={isFetching}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg text-xs text-slate-200 transition-colors disabled:opacity-50"
        >
          <FiRefreshCw className={`text-sm ${isFetching ? 'animate-spin' : ''}`} />
          Làm mới
        </button>
      </div>

      {/* Bộ lọc — gọn: 1 hàng duy nhất, label nằm cạnh control */}
      <div className="card px-3 py-2.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {/* Granularity */}
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-slate-400 shrink-0">Chế độ</span>
            <div className="flex gap-0.5 bg-slate-900 border border-slate-700 rounded-md p-0.5">
              {GRANULARITIES.map((g) => (
                <button
                  key={g.key}
                  onClick={() => setGranularity(g.key)}
                  className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                    granularity === g.key
                      ? 'bg-cyan-500/20 text-cyan-400'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {g.label}
                </button>
              ))}
            </div>
          </div>

          {/* Khoảng thời gian */}
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-slate-400 shrink-0">Từ</span>
            <input
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="w-[132px] px-2 py-1 bg-slate-800 border border-slate-700 rounded-md text-xs text-slate-100 focus:outline-none focus:ring-1 focus:ring-cyan-500 focus:border-transparent"
            />
            <span className="text-xs text-slate-500">→</span>
            <input
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="w-[132px] px-2 py-1 bg-slate-800 border border-slate-700 rounded-md text-xs text-slate-100 focus:outline-none focus:ring-1 focus:ring-cyan-500 focus:border-transparent"
            />
          </div>

          {/* Nút bỏ lọc */}
          <button
            onClick={() => {
              setFrom('');
              setTo('');
            }}
            className="px-2.5 py-1 bg-slate-700 hover:bg-slate-600 text-slate-200 rounded-md text-xs font-medium transition-colors"
          >
            Bỏ lọc
          </button>

          <p className="text-[11px] text-slate-500 ml-auto">
            Mặc định {DEFAULT_RANGE_DAYS[granularity]} ngày · Asia/Ho_Chi_Minh
          </p>
        </div>
      </div>

      {/* Thẻ tổng — gọn: icon nhỏ, số liệu 1 dòng */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-2.5">
        {statCards.map((stat, index) => (
          <div
            key={index}
            className={`card px-3 py-2.5 ${stat.bgColor} border ${stat.borderColor}`}
          >
            <div className="flex items-center gap-2.5">
              <div
                className={`p-1.5 ${stat.bgColor} rounded-lg ${stat.borderColor} border shrink-0`}
              >
                <stat.icon className={`text-base ${stat.textColor}`} />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] text-slate-400 truncate leading-tight">
                  {stat.title}
                </p>
                <p className={`text-base font-bold ${stat.textColor} truncate leading-tight`}>
                  {stat.value}
                </p>
                {stat.sub && (
                  <p className="text-[11px] text-slate-400 truncate leading-tight mt-0.5">
                    {stat.sub}
                  </p>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>

      {isLoading ? (
        <div className="card px-3 py-6 text-center text-sm text-slate-400">
          Đang tải số liệu...
        </div>
      ) : series.length === 0 ? (
        <div className="card px-3 py-6 text-center text-sm text-slate-400">
          <div className="flex flex-col items-center gap-1.5">
            <FiBarChart2 className="text-3xl text-slate-600" />
            <span>Chưa có số liệu trong khoảng thời gian này</span>
            <span className="text-xs text-slate-500">
              Chạy script backfill để nạp số liệu đơn hàng / nạp tiền cũ.
            </span>
          </div>
        </div>
      ) : (
        <>
          {/* Biểu đồ lượt truy cập */}
          <div className="card px-3 py-3">
            <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-1.5 mb-2">
              <FiEye className="text-cyan-400" />
              Lượt truy cập
            </h2>
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={series}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
                  <XAxis dataKey="label" {...AXIS_PROPS} />
                  <YAxis {...AXIS_PROPS} allowDecimals={false} />
                  <Tooltip
                    contentStyle={TOOLTIP_STYLE}
                    formatter={(value, name) => [value, name === 'visits' ? 'Lượt truy cập' : name]}
                    labelFormatter={(label) => `Kỳ: ${label}`}
                  />
                  <Line
                    type="monotone"
                    dataKey="visits"
                    stroke="#06b6d4"
                    strokeWidth={3}
                    dot={{ fill: '#06b6d4', strokeWidth: 2 }}
                    activeDot={{ r: 6, fill: '#06b6d4' }}
                    name="Lượt truy cập"
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Biểu đồ đơn hàng + doanh thu */}
          <div className="card px-3 py-3">
            <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-1.5 mb-2">
              <FiShoppingCart className="text-blue-400" />
              Đơn hàng và doanh thu
            </h2>
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={ordersChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
                  <XAxis dataKey="label" {...AXIS_PROPS} />
                  <YAxis yAxisId="left" {...AXIS_PROPS} allowDecimals={false} />
                  <YAxis
                    yAxisId="right"
                    orientation="right"
                    {...AXIS_PROPS}
                    tickFormatter={(v) => moneyShort(v)}
                  />
                  <Tooltip
                    contentStyle={TOOLTIP_STYLE}
                    formatter={(value, name) => {
                      if (name === 'doanhThu') return [`${money(value)}đ`, 'Doanh thu'];
                      return [value, 'Đơn hàng'];
                    }}
                    labelFormatter={(label) => `Kỳ: ${label}`}
                  />
                  <Legend />
                  <Bar
                    yAxisId="left"
                    dataKey="donHang"
                    fill="#3b82f6"
                    radius={[4, 4, 0, 0]}
                    name="Đơn hàng"
                  />
                  <Line
                    yAxisId="right"
                    type="monotone"
                    dataKey="doanhThu"
                    stroke="#22c55e"
                    strokeWidth={2}
                    dot={{ fill: '#22c55e', r: 3 }}
                    name="Doanh thu"
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Biểu đồ nạp tiền */}
          <div className="card px-3 py-3">
            <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-1.5 mb-2">
              <FiTrendingUp className="text-amber-400" />
              Lượt nạp tiền và tổng tiền nạp
            </h2>
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={depositsChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
                  <XAxis dataKey="label" {...AXIS_PROPS} />
                  <YAxis yAxisId="left" {...AXIS_PROPS} allowDecimals={false} />
                  <YAxis
                    yAxisId="right"
                    orientation="right"
                    {...AXIS_PROPS}
                    tickFormatter={(v) => moneyShort(v)}
                  />
                  <Tooltip
                    contentStyle={TOOLTIP_STYLE}
                    formatter={(value, name) => {
                      if (name === 'tongTien') return [`${money(value)}đ`, 'Tổng tiền nạp'];
                      return [value, 'Số lần nạp'];
                    }}
                    labelFormatter={(label) => `Kỳ: ${label}`}
                  />
                  <Legend />
                  <Bar
                    yAxisId="left"
                    dataKey="soLan"
                    fill="#f59e0b"
                    radius={[4, 4, 0, 0]}
                    name="Số lần nạp"
                  />
                  <Line
                    yAxisId="right"
                    type="monotone"
                    dataKey="tongTien"
                    stroke="#06b6d4"
                    strokeWidth={2}
                    dot={{ fill: '#06b6d4', r: 3 }}
                    name="Tổng tiền nạp"
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Biểu đồ tài khoản đã bán */}
          <div className="card px-3 py-3">
            <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-1.5 mb-2">
              <FiBarChart2 className="text-purple-400" />
              Số tài khoản đã bán
            </h2>
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={series}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
                  <XAxis dataKey="label" {...AXIS_PROPS} />
                  <YAxis {...AXIS_PROPS} allowDecimals={false} />
                  <Tooltip
                    contentStyle={TOOLTIP_STYLE}
                    formatter={(value) => [value, 'Tài khoản đã bán']}
                    labelFormatter={(label) => `Kỳ: ${label}`}
                  />
                  <Bar
                    dataKey="accountsSold"
                    fill="#8b5cf6"
                    radius={[4, 4, 0, 0]}
                    name="Tài khoản đã bán"
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
