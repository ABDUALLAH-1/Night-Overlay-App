import * as React from 'react';
import { Toaster as Sonner, toast } from 'sonner';

type ToasterProps = React.ComponentProps<typeof Sonner>;

const Toaster = ({ ...props }: ToasterProps) => {
  return (
    <Sonner
      theme="dark"
      className="toaster group"
      toastOptions={{
        classNames: {
          toast:
            'group toast group-[.toaster]:bg-[#0d0f14]/95 group-[.toaster]:backdrop-blur-xl group-[.toaster]:text-[#fafafa] group-[.toaster]:border-[#27272a] group-[.toaster]:shadow-[0_8px_32px_rgba(0,0,0,0.6)] group-[.toaster]:rounded-xl group-[.toaster]:border group-[.toaster]:p-4 group-[.toaster]:gap-3',
          description: 'group-[.toast]:text-[#a1a1aa] group-[.toast]:text-xs group-[.toast]:leading-relaxed',
          actionButton:
            'group-[.toast]:bg-primary group-[.toast]:text-primary-foreground group-[.toast]:font-medium group-[.toast]:rounded-lg',
          cancelButton:
            'group-[.toast]:bg-secondary group-[.toast]:text-muted-foreground group-[.toast]:rounded-lg',
          title: 'group-[.toast]:font-semibold group-[.toast]:text-sm group-[.toast]:text-white',
          icon: 'group-[.toast]:text-primary',
        },
      }}
      {...props}
    />
  );
};

export { Toaster, toast };
