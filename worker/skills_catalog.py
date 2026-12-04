"""Canonical skills: the resume lexicon *and* the seed for skills/skill_aliases.

Each entry: (canonical name, category, aliases, ambiguous). Ambiguous names
("Go", "R", "Spark") are common English words, so the resume lexicon only
matches them inside a Skills section.

`category` groups skills for display. `KIND` (below) says what a skill *is*, so a programming language, a
framework, a concept and a practical capability are never confused: Python is a language, PyTorch a framework,
Model Evaluation a capability. Career roles are not skills and never appear here.

Aliases include GitHub's linguist language names ("Dockerfile", "HCL", "PLpgSQL"), which GitHub reports for
repositories; without them each would become a separate, meaningless skill.
"""

from __future__ import annotations

import re
from typing import Dict, List, Tuple

Entry = Tuple[str, str, List[str], bool]

CATALOG: List[Entry] = [
    # Languages
    ("Python", "language", ["py", "python3"], False),
    ("Java", "language", [], False),
    ("JavaScript", "language", ["js", "ecmascript"], False),
    ("TypeScript", "language", ["ts"], False),
    ("C", "language", [], True),
    ("C++", "language", ["cpp"], False),
    ("C#", "language", ["csharp"], False),
    ("Go", "language", ["golang"], True),
    ("Rust", "language", [], True),
    ("Kotlin", "language", [], False),
    ("Swift", "language", [], True),
    ("R", "language", [], True),
    ("Julia", "language", [], True),
    ("Scala", "language", [], False),
    ("MATLAB", "language", [], False),
    ("SQL", "language", ["plpgsql", "pl/pgsql", "tsql", "t-sql", "plsql", "pl/sql"], False),
    ("Bash", "language", ["shell", "shell scripting"], False),
    ("CUDA", "language", [], False),
    ("HTML", "language", ["html5"], False),
    ("CSS", "language", ["css3", "scss", "sass"], False),
    ("Jupyter Notebook", "tool", ["jupyter", "jupyter notebooks"], False),
    # ML / DL frameworks
    ("PyTorch", "ml_framework", ["torch"], False),
    ("TensorFlow", "ml_framework", ["tf", "tensorflow2"], False),
    ("Keras", "ml_framework", [], False),
    ("JAX", "ml_framework", [], False),
    ("scikit-learn", "ml_framework", ["sklearn", "scikit learn"], False),
    ("XGBoost", "ml_framework", [], False),
    ("LightGBM", "ml_framework", [], False),
    ("Hugging Face Transformers", "ml_framework", ["transformers", "huggingface", "hugging face"], False),
    ("LangChain", "llm", [], False),
    ("LlamaIndex", "llm", ["llama index", "llama_index"], False),
    ("OpenCV", "cv", ["cv2"], False),
    ("spaCy", "nlp", [], False),
    ("NLTK", "nlp", [], False),
    ("Pandas", "data", [], False),
    ("NumPy", "data", [], False),
    ("SciPy", "data", [], False),
    ("Matplotlib", "data", [], False),
    ("Seaborn", "data", [], False),
    ("Plotly", "data", [], False),
    ("Apache Spark", "data", ["spark", "pyspark"], True),
    ("Apache Airflow", "mlops", ["airflow"], False),
    ("Apache Kafka", "data", ["kafka"], False),
    ("dbt", "data", [], True),
    ("Tableau", "data", [], False),
    ("Power BI", "data", ["powerbi"], False),
    # ML concepts
    ("Machine Learning", "concept", ["ml"], False),
    ("Deep Learning", "concept", ["dl"], False),
    ("Natural Language Processing", "concept", ["nlp", "NLP"], False),
    ("Computer Vision", "concept", ["cv"], False),
    ("Reinforcement Learning", "concept", ["rl"], False),
    ("Large Language Models", "llm", ["llm", "llms", "LLM", "LLMs"], False),
    ("Retrieval-Augmented Generation", "llm", ["rag", "RAG", "retrieval augmented generation", "retrieval-augmented"], False),
    ("Prompt Engineering", "llm", [], False),
    ("Fine-tuning", "llm", ["fine tuning", "finetuning", "lora", "qlora", "peft"], False),
    ("Generative AI", "llm", ["genai", "gen ai"], False),
    ("Diffusion Models", "llm", ["diffusion model", "stable diffusion", "diffusers", "text-to-image", "text to image"], False),
    ("Transformers (architecture)", "concept", ["transformer models", "attention mechanism"], False),
    ("Convolutional Neural Networks", "concept", ["cnn", "cnns"], False),
    ("Recurrent Neural Networks", "concept", ["rnn", "rnns", "lstm", "lstms"], False),
    ("Statistics", "concept", ["statistical analysis", "hypothesis testing", "statistical inference", "statsmodels"], False),  # "a/b testing" belongs to A/B Testing only (it double-counted)
    ("Probability", "concept", [], False),
    ("Linear Algebra", "concept", [], False),
    ("Calculus and Optimization", "concept", ["gradient descent", "stochastic gradient descent", "convex optimization", "numerical optimization", "multivariable calculus", "automatic differentiation"], False),
    ("Data Structures and Algorithms", "concept", ["dsa", "data structures", "algorithms"], False),
    ("Time Series Analysis", "concept", ["time series", "forecasting"], False),
    ("Recommender Systems", "concept", ["recommendation systems"], False),
    ("Object Detection", "cv", ["yolo"], False),
    ("Image Segmentation", "cv", ["segmentation"], False),
    ("Vector Databases", "llm", ["vector db", "faiss", "pinecone", "chromadb", "chroma", "weaviate", "milvus", "qdrant"], False),
    # Specialist skills for the 20-direction career catalog (speech, graph, edge/federated, LLM evaluation,
    # agents, multimodal, infrastructure). Ambiguous everyday words are not used as aliases.
    ("Speech Recognition", "speech", ["asr", "automatic speech recognition", "speech-to-text", "speech to text"], False),
    ("Text-to-Speech", "speech", ["tts", "speech synthesis", "text to speech"], False),
    ("Audio Signal Processing", "speech", ["audio processing", "librosa", "torchaudio"], False),
    ("Graph Neural Networks", "graph", ["gnn", "gnns", "graph neural network", "pytorch geometric", "dgl"], False),
    ("Knowledge Graphs", "graph", ["knowledge graph"], False),
    ("NetworkX", "graph", [], False),
    ("Neo4j", "database", ["cypher"], False),
    ("Federated Learning", "edge", ["flower federated learning"], False),
    ("Differential Privacy", "edge", [], False),
    ("TensorFlow Lite", "edge", ["tflite", "tf lite", "litert"], False),
    ("On-device ML", "edge", ["tinyml", "edge ai", "on-device ai", "edge ml", "core ml", "coreml"], False),
    ("Model Quantization", "mlops", ["quantization", "gptq", "awq", "int8 quantization"], False),
    ("Distributed Training", "mlops", ["deepspeed", "fsdp", "horovod", "distributed data parallel"], False),
    ("LLM Evaluation", "llm", ["llm evals", "llm eval", "ragas", "llm-as-a-judge", "deepeval", "lm-evaluation-harness"], False),
    ("AI Safety", "concept", ["ai alignment", "red teaming", "responsible ai"], False),
    ("LLM Application Security", "concept", ["prompt injection", "llm security", "owasp llm", "llm guardrails", "nemo guardrails", "guardrails ai", "jailbreak detection"], False),
    ("AI Agents", "llm", ["agentic ai", "llm agents", "langgraph", "autogen", "crewai", "multi-agent systems"], False),
    ("Vision-Language Models", "llm", ["vlm", "vlms", "vision language models", "multimodal llms"], False),
    ("ROS", "robotics", ["robot operating system", "ros2"], False),
    ("Simulation", "robotics", ["gazebo", "mujoco", "isaac sim", "gymnasium", "openai gym"], False),
    # "motion planning" used to be a Control Systems alias; planning paths and controlling actuators are different
    # competencies (framework 2026.11-draft.4), so it now counts as Motion Planning evidence only.
    ("Control Systems", "robotics", ["control systems", "pid control", "pid controller", "model predictive control"], False),
    ("Motion Planning", "robotics", ["motion planning", "path planning", "trajectory planning", "trajectory optimization", "moveit", "nav2 planner", "rrt*", "sampling-based planning"], False),
    ("Robot Localization", "robotics", ["robot localization", "robot localisation", "slam", "amcl", "particle filter", "extended kalman filter", "sensor fusion", "visual odometry"], False),
    # Practical capabilities: what someone can do, shown by work rather than by naming a tool. Aliases are
    # multi-word phrases only, so ordinary prose doesn't trigger them.
    ("Model Evaluation", "concept", ["cross-validation", "cross validation", "confusion matrix", "roc auc", "roc curve", "precision and recall", "evaluation metrics", "error analysis", "model evaluation"], False),
    ("Data Preparation", "data", ["data cleaning", "data preprocessing", "feature engineering", "data wrangling", "data preparation"], False),
    ("Model Deployment", "mlops", ["model deployment", "model serving", "inference api", "deployed the model", "deploy the model"], False),
    ("Model Monitoring", "mlops", ["model monitoring", "data drift", "drift detection", "ml observability", "llm observability", "evidently", "langfuse", "langsmith"], False),
    ("Software Testing", "backend", ["unit testing", "unit tests", "pytest", "integration testing", "integration tests", "test-driven development", "jest", "vitest"], False),
    ("Experimental Design", "concept", ["experimental design", "experiment design", "ablation study", "ablation studies", "paper reproduction", "reproduced the paper"], False),
    ("Data Visualization", "data", ["data visualization", "data visualisation"], False),
    ("Embeddings", "llm", ["text embeddings", "sentence embeddings", "sentence-transformers", "sentence transformers", "embedding model", "embedding models", "semantic search", "vector search"], False),
    # MLOps / infra
    ("Docker", "mlops", ["dockerfile", "docker compose", "docker-compose"], False),
    ("Kubernetes", "mlops", ["k8s"], False),
    ("MLflow", "mlops", [], False),
    ("Weights & Biases", "mlops", ["wandb", "weights and biases"], False),
    ("DVC", "mlops", [], False),
    ("Kubeflow", "mlops", [], False),
    ("ONNX", "mlops", [], False),
    ("TensorRT", "mlops", [], False),
    ("Triton Inference Server", "mlops", ["triton"], True),
    ("vLLM", "mlops", [], False),
    ("CI/CD", "mlops", ["github actions", "jenkins", "continuous integration"], False),
    ("Observability", "mlops", ["opentelemetry", "distributed tracing", "prometheus", "grafana"], False),
    ("Terraform", "mlops", ["hcl"], False),
    ("AWS", "cloud", ["amazon web services", "sagemaker", "ec2", "s3"], False),
    ("Google Cloud", "cloud", ["gcp", "google cloud platform", "vertex ai", "bigquery"], False),
    ("Azure", "cloud", ["microsoft azure", "azure ml"], False),
    ("Linux", "tool", ["unix"], False),
    ("Git", "tool", ["github", "gitlab", "version control"], False),
    # Backend / data stores
    ("FastAPI", "backend", [], False),
    ("Flask", "backend", [], False),
    ("Django", "backend", [], False),
    ("Node.js", "backend", ["nodejs", "node"], True),
    ("React", "frontend", ["reactjs", "react.js"], True),
    ("Next.js", "frontend", ["nextjs"], False),
    ("Streamlit", "frontend", [], False),
    ("Gradio", "frontend", [], False),
    ("REST APIs", "backend", ["rest", "restful", "rest api"], False),
    ("GraphQL", "backend", [], False),
    ("PostgreSQL", "database", ["postgres", "psql"], False),
    ("MySQL", "database", [], False),
    ("MongoDB", "database", ["mongo"], False),
    ("Redis", "database", [], False),
    ("Elasticsearch", "database", ["elastic search"], False),
    # Added 2026-11-30 from the ML Engineer JD profile (JDS SKILLS/phase1): skills employers name that the catalogue
    # had no entry for, so a resume naming them could never match the role profile. A parent's existing alias (e.g.
    # "feature engineering" under Data Preparation) is kept, so the resume lexicon credits both the new skill and its
    # parent; see PARENT below.
    ("Feature Engineering", "data", ["feature engineering", "feature extraction", "feature selection", "feature store", "feature stores"], False),
    ("Data Pipelines", "data", ["data pipeline", "data pipelines", "ETL", "ELT", "etl pipeline", "etl pipelines", "elt pipelines"], False),
    ("MLOps", "mlops", ["ml ops", "ml operations", "machine learning operations"], False),
    ("LLMOps", "mlops", ["llm ops", "llm operations"], False),
    ("Inference Optimization", "mlops", ["inference optimisation", "model optimization", "model optimisation", "model compression", "low-latency inference"], False),
    ("A/B Testing", "concept", ["a/b testing", "a/b tests", "ab testing", "split testing"], False),
    ("Experiment Tracking", "mlops", ["experiment tracking", "experiment management"], False),
    ("Model Registry", "mlops", ["model registry", "model registries", "model versioning"], False),
    ("DeepSpeed", "ml_framework", ["deepspeed", "deep speed"], False),
    # ── Catalogue v3 (2026-12-01): mined from the JD corpus for the 43 roles (JDS SKILLS/phase1/mine_catalogue_gaps.py;
    # evidence counts in phase1/out/v1.3/catalogue/catalogue_v3_additions.csv). Only names used by >= 200 companies and
    # unambiguous as written; ambiguous bare words get multi-word aliases only ("Spring Boot", never "spring").
    # Languages
    ("PHP", "language", [], False),
    ("Ruby", "language", [], False),
    ("Objective-C", "language", ["objective c", "objc"], False),
    ("Dart", "language", [], True),
    ("Perl", "language", [], False),
    ("Groovy", "language", [], True),
    ("Elixir", "language", [], False),
    ("Solidity", "language", [], False),
    ("PowerShell", "language", [], False),
    # Frontend
    ("Angular", "frontend", ["angularjs", "angular.js", "angular js"], False),
    ("Vue.js", "frontend", ["vuejs", "vue js", "vue.js", "nuxt.js", "nuxt"], False),
    ("Redux", "frontend", ["redux toolkit"], False),
    ("jQuery", "frontend", [], False),
    ("Bootstrap", "frontend", [], True),
    ("Tailwind CSS", "frontend", ["tailwind", "tailwindcss"], False),
    ("RxJS", "frontend", [], False),
    ("Storybook", "frontend", [], False),
    # Backend frameworks and runtimes
    ("Spring Boot", "backend", ["spring boot", "spring framework", "spring mvc", "spring cloud", "spring security"], False),
    ("Hibernate", "backend", ["jpa", "spring data jpa"], False),
    (".NET", "backend", ["dotnet", ".net core", ".net framework", "asp.net", "asp.net core", "asp.net mvc", "net core"], False),
    ("Express.js", "backend", ["expressjs", "express.js", "express js"], False),
    ("NestJS", "backend", ["nest.js", "nestjs"], False),
    ("Laravel", "backend", [], False),
    ("Symfony", "backend", [], False),
    ("Ruby on Rails", "backend", ["ruby on rails", "rails framework", "ror"], False),
    ("Celery", "backend", [], False),
    ("gRPC", "backend", [], False),
    ("RabbitMQ", "backend", ["rabbit mq"], False),
    ("Microservices", "concept", ["microservice", "microservices architecture", "micro-services"], False),
    # Mobile
    ("Android", "mobile", ["android sdk", "android development", "android studio"], False),
    ("iOS", "mobile", ["ios development", "ios app", "ios apps", "ios applications", "ios sdk"], True),
    ("Flutter", "mobile", [], False),
    ("React Native", "mobile", ["react-native"], False),
    ("Jetpack Compose", "mobile", ["jetpack", "compose ui"], False),
    ("SwiftUI", "mobile", [], False),
    ("UIKit", "mobile", [], False),
    ("Xamarin", "mobile", [], False),
    ("Ionic", "mobile", [], True),
    ("Firebase", "mobile", [], False),
    ("Xcode", "mobile", [], False),
    # Testing and QA
    ("Selenium", "testing", ["selenium webdriver", "webdriver"], False),
    ("Cypress", "testing", ["cypress.io"], False),
    ("Playwright", "testing", [], False),
    ("Appium", "testing", [], False),
    ("Postman", "testing", [], False),
    ("JMeter", "testing", ["apache jmeter"], False),
    ("TestNG", "testing", [], False),
    ("JUnit", "testing", ["junit5", "junit 5"], False),
    ("Mockito", "testing", [], False),
    ("Cucumber", "testing", ["gherkin"], False),
    ("Manual Testing", "testing", ["manual testing", "manual qa", "test case design"], False),
    ("API Testing", "testing", ["api testing", "rest assured", "rest-assured"], False),
    ("Performance Testing", "testing", ["performance testing", "load testing", "stress testing"], False),
    ("TestRail", "testing", [], False),
    # DevOps, cloud and observability
    ("Ansible", "mlops", [], False),
    ("Helm", "mlops", ["helm charts", "helm chart"], True),
    ("Datadog", "mlops", [], False),
    ("Splunk", "mlops", [], False),
    ("ELK Stack", "mlops", ["elk", "elk stack", "logstash", "kibana"], False),
    ("CloudFormation", "cloud", ["aws cloudformation"], False),
    ("Argo CD", "mlops", ["argocd", "argo cd"], False),
    ("OpenShift", "cloud", [], False),
    ("AWS Lambda", "cloud", ["aws lambda", "lambda functions"], False),
    ("Site Reliability Engineering", "concept", ["sre", "site reliability"], False),
    ("Infrastructure as Code", "concept", ["infrastructure as code", "iac"], False),
    # Data platforms and stores
    ("Snowflake", "data", [], False),
    ("Databricks", "data", [], False),
    ("Amazon Redshift", "data", ["redshift", "aws redshift"], False),
    ("Azure Data Factory", "data", ["azure data factory", "adf"], False),
    ("Hadoop", "data", ["hdfs", "apache hadoop", "mapreduce"], False),
    ("Apache Hive", "data", ["hive", "hiveql"], False),
    ("Apache Flink", "data", ["flink"], False),
    ("Informatica", "data", [], False),
    ("SSIS", "data", ["sql server integration services"], False),
    ("Looker", "data", ["lookml"], False),
    ("Data Modeling", "data", ["data modeling", "data modelling", "dimensional modeling", "dimensional modelling", "star schema"], False),
    ("Data Warehousing", "data", ["data warehousing", "data warehouse", "data warehouses", "dwh"], False),
    ("Excel", "data", ["ms excel", "microsoft excel", "advanced excel", "excel vba", "pivot tables"], True),
    ("DynamoDB", "database", ["dynamo db", "amazon dynamodb"], False),
    ("Cassandra", "database", ["apache cassandra"], False),
    ("MariaDB", "database", [], False),
    ("SQL Server", "database", ["sql server", "ms sql", "mssql", "ms sql server", "microsoft sql server"], False),
    ("Oracle Database", "database", ["oracle db", "oracle database", "oracle sql"], False),
    ("SQLite", "database", [], False),
    ("ClickHouse", "database", [], False),
    ("NoSQL", "database", ["no-sql"], False),
    # Engineering practice and tools
    ("Object-Oriented Programming", "concept", ["oop", "oops", "object-oriented programming", "object oriented programming", "object-oriented design", "ood"], False),
    ("Design Patterns", "concept", ["design patterns", "solid principles"], False),
    ("System Design", "concept", ["system design", "system architecture", "distributed system design"], False),
    ("Agile", "concept", ["scrum", "kanban", "agile methodologies", "agile methodology"], False),
    ("SDLC", "concept", ["software development life cycle", "software development lifecycle"], False),
    ("Jira", "tool", [], False),
    ("Confluence", "tool", [], False),
    ("Figma", "tool", [], False),
    ("Maven", "tool", ["apache maven"], False),
    ("Gradle", "tool", [], False),
    # Security
    ("Penetration Testing", "security", ["penetration testing", "pen testing", "pentesting", "vapt", "ethical hacking"], False),
    ("OWASP", "security", ["owasp top 10"], False),
    ("SIEM", "security", ["security information and event management"], False),
    ("Network Security", "security", ["network security", "firewalls", "ids/ips", "intrusion detection"], False),
    ("Identity and Access Management", "security", ["identity and access management", "iam", "okta", "oauth", "saml", "sso"], False),
    ("Vulnerability Assessment", "security", ["vulnerability assessment", "vulnerability management", "vulnerability scanning"], False),
    # Enterprise platforms
    ("Salesforce", "enterprise", ["apex", "salesforce lightning", "lightning web components", "lwc", "soql"], False),
    # Salesforce sub-skills (2026-12-01): one umbrella skill left Salesforce JDs with < 3 skills; each appears in
    # >= 106 of the 554 Salesforce full-text JDs. Salesforce keeps its aliases, so it is still credited too.
    ("Apex", "enterprise", ["apex classes", "apex triggers"], False),
    ("Lightning Web Components", "enterprise", ["lwc", "lightning web components"], False),
    ("SOQL", "enterprise", ["sosl"], False),
    ("Visualforce", "enterprise", [], False),
    ("Salesforce Sales Cloud", "enterprise", ["sales cloud"], False),
    ("Salesforce Service Cloud", "enterprise", ["service cloud"], False),
    ("ServiceNow", "enterprise",["servicenow itsm", "servicenow itom"], False),
    ("SAP", "enterprise", ["sap abap", "abap", "sap hana", "sap s/4hana"], False),
    ("SharePoint", "enterprise", [], False),
    ("WordPress", "enterprise", [], False),
    ("Shopify", "enterprise", [], False),
    ("Magento", "enterprise", [], False),
    # Games, blockchain, embedded
    ("Unity", "games", ["unity3d", "unity engine"], True),
    ("Unreal Engine", "games", ["unreal engine", "ue4", "ue5"], False),
    ("Blockchain", "concept", ["web3", "ethereum", "smart contracts", "smart contract"], False),
    ("RTOS", "embedded", ["freertos", "real-time operating system", "real time operating system", "zephyr"], False),
    ("Microcontrollers", "embedded", ["microcontroller", "microcontrollers", "mcu", "stm32", "arm cortex"], False),
    ("Embedded Linux", "embedded", ["embedded linux", "yocto", "buildroot"], False),
    ("Serial Protocols", "embedded", ["i2c", "spi", "uart", "can bus", "modbus"], False),
]

# Parent of each skill added above: the existing skill it specialises (or, for Data Pipelines and the *Ops skills, the
# group it belongs to). Used for display grouping and roll-up; the parent keeps its own aliases, so the resume lexicon
# already credits the parent whenever the child phrase appears.
PARENT: Dict[str, str] = {
    "Feature Engineering": "Data Preparation",
    "Data Pipelines": "Data Engineering",
    "MLOps": "ML Operations",
    "LLMOps": "MLOps",
    "Inference Optimization": "Model Deployment",
    "A/B Testing": "Experimental Design",
    "Experiment Tracking": "MLOps",
    "Model Registry": "MLOps",
    "DeepSpeed": "Distributed Training",
    # catalogue v3 (2026-12-01)
    "Spring Boot": "Java", "Hibernate": "Java", "Express.js": "Node.js", "NestJS": "Node.js", "Laravel": "PHP",
    "Symfony": "PHP", "Ruby on Rails": "Ruby", "Flutter": "Dart", "SwiftUI": "iOS", "UIKit": "iOS", "Jetpack Compose": "Android",
    "Selenium": "Software Testing", "Cypress": "Software Testing", "Playwright": "Software Testing", "Appium": "Software Testing",
    "JUnit": "Software Testing", "TestNG": "Software Testing", "Mockito": "Software Testing", "Cucumber": "Software Testing",
    "JMeter": "Performance Testing", "Manual Testing": "Software Testing", "API Testing": "Software Testing",
    "Performance Testing": "Software Testing", "Argo CD": "CI/CD", "Helm": "Kubernetes", "OpenShift": "Kubernetes",
    "Datadog": "Observability", "Splunk": "Observability", "ELK Stack": "Observability", "CloudFormation": "Infrastructure as Code",
    "AWS Lambda": "AWS", "Amazon Redshift": "Data Warehousing", "Snowflake": "Data Warehousing", "Apache Hive": "Hadoop",
    "Penetration Testing": "Vulnerability Assessment",
    "Apex": "Salesforce", "Lightning Web Components": "Salesforce", "SOQL": "Salesforce", "Visualforce": "Salesforce",
    "Salesforce Sales Cloud": "Salesforce", "Salesforce Service Cloud": "Salesforce",
}


CAPABILITIES = {
    "Model Evaluation", "Data Preparation", "Model Deployment", "Model Monitoring", "Software Testing", "Experimental Design",
    "Data Visualization", "Prompt Engineering", "Fine-tuning", "Retrieval-Augmented Generation", "Distributed Training",
    "Model Quantization", "LLM Evaluation", "Time Series Analysis", "CI/CD", "Simulation", "Observability",
    "Feature Engineering", "Data Pipelines", "Inference Optimization", "A/B Testing", "Experiment Tracking",
    "Manual Testing", "API Testing", "Performance Testing", "Data Modeling", "Data Warehousing", "System Design",
    "Penetration Testing", "Vulnerability Assessment",
}
CONCEPT_CATEGORIES = {"concept", "security"}
PLATFORMS = {"AWS", "Google Cloud", "Azure", "Linux", "Kubernetes", "Android", "iOS", "Snowflake", "Databricks", "Salesforce",
             "ServiceNow", "SAP", "OpenShift", "AWS Lambda", "Hadoop", "Amazon Redshift"}
TOOLS = {"Git", "Docker", "Jupyter Notebook", "MLflow", "Weights & Biases", "DVC", "Tableau", "Power BI", "Terraform", "Apache Airflow", "Apache Kafka", "Neo4j", "PostgreSQL", "MySQL", "MongoDB", "Redis", "Elasticsearch", "Triton Inference Server", "vLLM", "TensorRT", "ONNX", "Kubeflow", "Streamlit", "Gradio", "ROS",
         "Jira", "Confluence", "Figma", "Postman", "JMeter", "TestRail", "Jenkins", "GitHub Actions", "Ansible", "Helm", "Grafana",
         "Prometheus", "Datadog", "Splunk", "ELK Stack", "Argo CD", "Maven", "Gradle", "Xcode", "Excel", "Looker", "Informatica",
         "SSIS", "Azure Data Factory", "CloudFormation", "DynamoDB", "Cassandra", "MariaDB", "SQL Server", "Oracle Database",
         "SQLite", "ClickHouse", "RabbitMQ", "SharePoint", "WordPress", "Shopify", "Magento", "Firebase"}


def kind_of(canonical: str) -> str:
    """What a skill is: language, framework, tool, platform, concept or capability. 'unknown' for skills outside the catalogue."""
    entry = next((e for e in CATALOG if e[0] == canonical), None)
    if entry is None:
        return "unknown"
    if canonical in CAPABILITIES:
        return "capability"
    if canonical in PLATFORMS:
        return "platform"
    if canonical in TOOLS:
        return "tool"
    category = entry[1]
    if category == "language":
        return "language"
    if category in CONCEPT_CATEGORIES or canonical in {"Large Language Models", "Generative AI", "Vector Databases", "AI Agents", "Vision-Language Models",
                                                        "Graph Neural Networks", "Knowledge Graphs", "Federated Learning", "Differential Privacy", "On-device ML",
                                                        "Speech Recognition", "Text-to-Speech", "Audio Signal Processing", "Object Detection", "Image Segmentation",
                                                        "Embeddings", "Control Systems", "AI Safety", "REST APIs", "Diffusion Models",
                                                        "LLM Application Security", "Motion Planning", "Robot Localization",
                                                        "MLOps", "LLMOps", "Model Registry"}:
        return "concept"
    return "framework"


KIND: Dict[str, str] = {name: kind_of(name) for name, _c, _a, _amb in CATALOG}


def alias_key(name: str) -> str:
    """Normalization used for skill_aliases.alias and every lookup."""
    key = name.strip().lower()
    key = key.replace("&", " and ")
    key = re.sub(r"[\s_]+", " ", key)
    return key.strip(" .,;:")


def alias_map() -> Dict[str, str]:
    """alias_key → canonical name, including each canonical name itself. A canonical name always wins over another
    skill's alias; between aliases, the first entry wins (the same rule skills.seed writes to the database)."""
    out: Dict[str, str] = {alias_key(canonical): canonical for canonical, _c, _a, _amb in CATALOG}
    for canonical, _cat, aliases, _amb in CATALOG:
        for a in aliases:
            out.setdefault(alias_key(a), canonical)
    return out


def category_of(canonical: str) -> str:
    for name, cat, _a, _amb in CATALOG:
        if name == canonical:
            return cat
    return "other"
