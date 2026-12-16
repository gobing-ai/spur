import PlanningDocMarkdownBody from '../../components/planning-docs/PlanningDocMarkdownBody';

export interface PlanMarkdownBodyProps {
    source: string;
    className?: string;
}

export default function PlanMarkdownBody(props: PlanMarkdownBodyProps) {
    return <PlanningDocMarkdownBody kind="plan" {...props} />;
}
