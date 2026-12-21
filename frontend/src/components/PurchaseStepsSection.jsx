import { Link } from 'react-router-dom';
import { FiArrowRight, FiCreditCard, FiKey, FiSearch, FiUserPlus } from 'react-icons/fi';

const STEPS = [
  {
    id: 'register',
    step: 'BƯỚC 1',
    title: 'Đăng ký tài khoản',
    text: 'Tạo tài khoản trên web để đặt mua và theo dõi đơn hàng.',
    Icon: FiUserPlus,
    action: { type: 'auth', view: 'register' },
  },
  {
    id: 'choose-account',
    step: 'BƯỚC 2',
    title: 'Chọn tài khoản ưng ý',
    text: 'Tìm tài khoản, lọc theo GTDH, BP, giá và chọn tài khoản phù hợp.',
    Icon: FiSearch,
    action: { type: 'link', to: '/shop' },
  },
  {
    id: 'payment',
    step: 'BƯỚC 3',
    title: 'Thanh toán an toàn',
    text: 'Nạp tiền và thanh toán qua kênh hỗ trợ, giao dịch được bảo vệ.',
    Icon: FiCreditCard,
    action: { type: 'link', to: '/profile?view=deposit' },
  },
  {
    id: 'receive-account',
    step: 'BƯỚC 4',
    title: 'Nhận tài khoản',
    text: 'Nhận thông tin đăng nhập và bàn giao tài khoản nhanh chóng.',
    Icon: FiKey,
    action: { type: 'link', to: '/profile?view=purchased-accounts' },
  },
];

const StepAction = ({ step }) => {
  const className =
    'inline-flex items-center justify-center gap-1 text-center transition-colors hover:text-primary dark:hover:text-primary-light';

  if (step.action.type === 'auth') {
    return (
      <button
        type="button"
        onClick={() =>
          window.dispatchEvent(
            new CustomEvent('openAuthDrawer', { detail: { view: step.action.view } })
          )
        }
        className={className}
      >
        {step.title}
        <FiArrowRight className="h-3.5 w-3.5 opacity-0 transition-opacity group-hover:opacity-100" aria-hidden="true" />
      </button>
    );
  }

  return (
    <Link to={step.action.to} className={className}>
      {step.title}
      <FiArrowRight className="h-3.5 w-3.5 opacity-0 transition-opacity group-hover:opacity-100" aria-hidden="true" />
    </Link>
  );
};

const PurchaseStepsSection = () => (
  <section
    aria-labelledby="purchase-steps-title"
    className="bg-slate-50/70 py-8 dark:bg-dark-light/30 md:py-12"
  >
    <div className="container-custom">
      <div className="mb-6 text-center md:mb-8">
        <h2
          id="purchase-steps-title"
          className="text-xl font-extrabold text-slate-900 dark:text-white md:text-2xl lg:text-3xl"
        >
          Mua tài khoản FIFA Online chỉ với 4 bước
        </h2>
        <div className="mx-auto mt-3 h-1 w-16 rounded-full bg-gradient-to-r from-primary to-primary-light" />
      </div>

      <ol className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4 lg:gap-5">
        {STEPS.map((step) => {
          const { Icon } = step;

          return (
            <li key={step.id} className="group">
              <div className="flex h-full flex-col items-center rounded-2xl border border-slate-200 bg-white px-3 py-5 text-center shadow-sm transition-all duration-300 hover:-translate-y-1 hover:border-primary/40 hover:shadow-xl dark:border-slate-800 dark:bg-dark-light dark:hover:border-primary-light/40">
                <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary ring-1 ring-primary/20 dark:bg-primary/10 dark:text-primary-light dark:ring-primary-light/20">
                  <Icon className="h-6 w-6" aria-hidden="true" />
                </div>

                <p className="text-[11px] font-extrabold tracking-[0.12em] text-primary dark:text-primary-light">
                  {step.step}
                </p>

                <h3 className="mt-1 text-sm font-bold text-slate-900 dark:text-white md:text-base">
                  <StepAction step={step} />
                </h3>

                <p className="mt-2 hidden text-xs leading-5 text-slate-500 dark:text-slate-400 sm:block">
                  {step.text}
                </p>

                <span className="mt-auto hidden pt-3 text-[11px] font-semibold uppercase tracking-wider text-primary opacity-0 transition-opacity group-hover:opacity-100 dark:text-primary-light sm:block">
                  Xem ngay
                </span>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  </section>
);

export default PurchaseStepsSection;
