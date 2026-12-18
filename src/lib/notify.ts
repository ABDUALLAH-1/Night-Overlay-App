import { toast } from 'sonner';

/** One toast call for the whole overlay. */
export const notify = (props: {
  title: string;
  description?: string;
  type?: 'success' | 'error' | 'inform' | 'warning';
}) => {
  switch (props.type) {
    case 'success':
      toast.success(props.title, { description: props.description });
      break;
    case 'error':
      toast.error(props.title, { description: props.description });
      break;
    case 'warning':
      toast.warning(props.title, { description: props.description });
      break;
    case 'inform':
    default:
      toast.info(props.title, { description: props.description });
      break;
  }
};
