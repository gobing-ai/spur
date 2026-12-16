import PlanningDocMarkdownBody from '../../components/planning-docs/PlanningDocMarkdownBody';

export interface DesignMarkdownBodyProps {
    source: string;
    className?: string;
}

export default function DesignMarkdownBody(props: DesignMarkdownBodyProps) {
    return <PlanningDocMarkdownBody kind="design" {...props} />;
}
