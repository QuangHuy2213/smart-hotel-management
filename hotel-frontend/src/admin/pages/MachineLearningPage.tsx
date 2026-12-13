import { Link } from 'react-router-dom';
import { useAuthStore } from '../../stores/auth.store';
import MlDashboardPanel from '../components/MlDashboardPanel';
import './MachineLearningPage.css';

export default function MachineLearningPage() {
  const user = useAuthStore(state => state.user);
  if (user?.role !== 'ADMIN') return <p role="alert">Bạn không có quyền quản lý Machine Learning.</p>;
  return (
    <main className="admin-ml-page pms-page">
      <header className="admin-ml-page-heading">
        <div>
          <h1>Machine Learning</h1>
          <p>Quản lý dữ liệu thực, đánh giá và theo dõi mô hình gợi ý khách sạn.</p>
        </div>
        <Link to="/admin/dashboard" className="admin-ml-back">Về tổng quan</Link>
      </header>
      <MlDashboardPanel key={user.id} reload={0} />
    </main>
  );
}
