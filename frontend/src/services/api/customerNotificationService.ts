import api from './config';

export interface CustomerNotification {
    id: string;
    kind: 'PERSONAL' | 'BROADCAST';
    title: string;
    message: string;
    type: string;
    priority: string;
    link?: string;
    isRead: boolean;
    createdAt: string;
}

export const getNotifications = async (): Promise<{ notifications: CustomerNotification[]; unreadCount: number }> => {
    const response = await api.get('/customer/notifications');
    return response.data.data;
};

export const getUnreadCount = async (): Promise<number> => {
    const response = await api.get('/customer/notifications/unread-count');
    return Number(response.data?.data?.unreadCount) || 0;
};

export const markNotificationRead = async (id: string): Promise<number> => {
    const response = await api.patch(`/customer/notifications/${encodeURIComponent(id)}/read`);
    return Number(response.data?.data?.unreadCount) || 0;
};

export const markAllNotificationsRead = async (): Promise<void> => {
    await api.patch('/customer/notifications/read-all');
};
